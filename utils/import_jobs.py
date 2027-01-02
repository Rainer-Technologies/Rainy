"""Reusable import routines for YouTube / Spotify imports.

These functions perform the actual download + database work and report
progress through a callback, returning a result dict. They are shared by:
  * the synchronous / streaming route handlers (foreground imports), and
  * the background job worker (queued imports).

Each function signature:
    fn(url, music_path, on_progress=None) -> dict

`on_progress(percent: int, message: str)` is optional. The returned dict
always contains a boolean `success`; on failure it also has `error`.
"""
import os


def spotify_match_score(track_title, track_artist, result):
    """Score a YouTube Music search result against a Spotify track."""
    def _tokens(s):
        return set((s or '').lower().split())

    title_score = 0.0
    rt = _tokens(result.get('title'))
    tt = _tokens(track_title)
    if rt and tt:
        title_score = len(rt & tt) / len(rt | tt)

    artist_score = 0.0
    ra = _tokens(result.get('artist'))
    ta = _tokens(track_artist)
    if ra and ta:
        artist_score = len(ra & ta) / len(ra | ta)

    return title_score + artist_score * 0.8


def download_best_spotify_match(downloader, track_title, track_artist, results, *, max_candidates=3):
    """Try the top YouTube Music match for a Spotify track, falling back to
    other close matches if the first video fails (e.g. age-restricted or
    unavailable). Returns ``(video_id, download_result)``."""
    scored = []
    seen = set()
    for r in results or []:
        vid = r.get('videoId')
        if not vid or vid in seen:
            continue
        seen.add(vid)
        scored.append((spotify_match_score(track_title, track_artist, r), vid))
    if not scored:
        return None, {'success': False, 'error': 'No playable match found on YouTube Music'}

    scored.sort(key=lambda item: item[0], reverse=True)
    top_score = scored[0][0]
    first_vid = scored[0][1]
    first_result = None

    tried = 0
    for score, vid in scored:
        if tried > 0:
            # Only fall back to genuinely close matches of the same song.
            if score < 0.9 or (top_score - score) > 0.35:
                break
        if tried >= max_candidates:
            break
        tried += 1
        res = downloader.download(f'https://www.youtube.com/watch?v={vid}')
        if first_result is None:
            first_result = res
        if res.get('success') and res.get('file_path'):
            return vid, res

    return first_vid, first_result or {'success': False, 'error': 'Download failed'}


def _noop(*_args, **_kwargs):
    pass


def _grant_import(owner_user_id, song_id):
    """Grant the importing user access to a song (personal import origin).

    Best-effort: never break an import over an ACL hiccup.
    """
    if not owner_user_id or not song_id:
        return
    try:
        from models.library_access import LibraryAccessModel
        LibraryAccessModel.grant(int(owner_user_id), int(song_id),
                                 origin='import')
    except Exception as e:  # noqa: BLE001
        print(f"[import-jobs] grant failed (user={owner_user_id}, "
              f"song={song_id}): {e}")


def _remember_video(song_id, video_id):
    """Note which YouTube video a song came from (seeds its radio later)."""
    if not video_id:
        return
    try:
        from models.database import Database
        Database.execute_query(
            "UPDATE songs SET youtube_id = %s, youtube_matched_at = NOW() "
            "WHERE id = %s AND youtube_id IS NULL", (video_id, song_id))
    except Exception as e:  # noqa: BLE001
        print(f"[import-jobs] could not store video id for song {song_id}: {e}")


def _cleanup_unused_cover(music_path, cover_path):
    """Delete a relative cover file under music_path if no song or playlist uses it."""
    if not music_path or not cover_path:
        return
    try:
        from models.database import Database
        norm_cover = cover_path.replace('\\', '/')
        ref = Database.execute_query(
            "SELECT 1 FROM songs WHERE cover_path = %s OR cover_path = %s "
            "UNION SELECT 1 FROM playlists WHERE cover_path = %s OR cover_path = %s",
            (cover_path, norm_cover, cover_path, norm_cover), fetch_one=True)
        if ref:
            return
        root = os.path.realpath(music_path)
        full = os.path.realpath(os.path.join(root, norm_cover))
        if (full != root
                and os.path.commonpath([root, full]) == root
                and os.path.isfile(full)):
            os.remove(full)
    except Exception as e:  # noqa: BLE001
        print(f"[import-jobs] could not clean up unused cover {cover_path}: {e}")


def _apply_cover_update(music_path, metadata, new_cover_path):
    """Update song cover_path and delete any orphaned scanner-extracted cover."""
    if not new_cover_path or not metadata:
        return
    from models.song import SongModel
    old_cover = metadata.get('cover_path')
    SongModel.update_song_metadata(metadata['path'], {'cover_path': new_cover_path})
    if old_cover and old_cover.replace('\\', '/') != new_cover_path.replace('\\', '/'):
        _cleanup_unused_cover(music_path, old_cover)


def import_youtube_song(url, music_path, on_progress=None, conflict_mode=None,
                        owner_user_id=None):
    """Import a single song from a YouTube / YouTube Music URL."""
    from utils.youtube import YouTubeDownloader
    from utils.scanner import MusicScanner
    from models.song import SongModel

    on_progress = on_progress or _noop
    on_progress(10, 'Connecting to YouTube...')

    downloader = YouTubeDownloader(music_path)
    result = downloader.download(url)

    if not result.get('success'):
        return {'success': False, 'error': result.get('error', 'Download failed')}

    if result.get('already_exists'):
        # Importer still needs to SEE an already-present song.
        try:
            rel = os.path.relpath(result.get('file_path'), music_path)
            existing = SongModel.get_song_by_path(rel)
            if existing:
                _grant_import(owner_user_id, existing['id'])
        except Exception as e:  # noqa: BLE001
            print(f"[import-jobs] grant-on-existing failed: {e}")
        return {
            'success': True,
            'already_exists': True,
            'title': result.get('title'),
            'artist': result.get('artist'),
            'message': result.get('message', 'Song already exists in library'),
        }

    if result.get('file_path'):
        from utils.scanner import enqueue_song_analysis
        scanner = MusicScanner(music_path)
        metadata = scanner.scan_single_file(result['file_path'], analysis=False)
        if metadata and metadata.get('id'):
            # Cross-source dedupe: different file/encode of a song already on
            # the system → enable the existing song instead of keeping a copy.
            from utils import dedupe
            dup = dedupe.finalize_new_song(
                result['file_path'], metadata['id'],
                duration=metadata.get('duration'))
            if dup:
                existing_id, kind, score = dup
                _cleanup_unused_cover(music_path, result.get('cover_path'))
                _grant_import(owner_user_id, existing_id)
                return {
                    'success': True,
                    'already_exists': True,
                    'title': result.get('title'),
                    'artist': result.get('artist'),
                    'message': f'Song already exists in library '
                               f'(matched by {kind}, {score:.0%} similar)',
                }
            _grant_import(owner_user_id, metadata['id'])
            _remember_video(metadata['id'], downloader._extract_video_id(url))
            _apply_cover_update(music_path, metadata, result.get('cover_path'))
            enqueue_song_analysis(metadata['id'])

    on_progress(100, 'Done')
    return {
        'success': True,
        'title': result.get('title'),
        'artist': result.get('artist'),
    }


def import_youtube_playlist(url, music_path, on_progress=None, conflict_mode='add',
                            owner_user_id=None):
    """Import a full YouTube / YouTube Music playlist, creating a Rainy playlist."""
    from utils.youtube import YouTubeDownloader
    from utils.scanner import MusicScanner
    from models.song import SongModel
    from models.playlist import PlaylistModel

    on_progress = on_progress or _noop
    conflict_mode = conflict_mode or 'add'
    on_progress(2, 'Fetching playlist...')

    def _dl_progress(current, total, message):
        percent = int((current / total) * 90) if total > 0 else 0
        on_progress(percent, message)

    downloader = YouTubeDownloader(music_path)
    result = downloader.download_playlist(url, progress_callback=_dl_progress)

    if not result.get('success'):
        return {'success': False, 'error': result.get('error', 'Download failed')}

    songs = result.get('songs', [])
    playlist_name = result.get('playlist_name', 'Imported Playlist')

    on_progress(90, 'Creating playlist and updating library...')

    if not songs:
        return {'success': False, 'error': 'No songs were downloaded from the playlist'}

    try:
        existing = PlaylistModel.get_playlist_by_name(
            playlist_name, owner_user_id)
        if existing and conflict_mode == 'override':
            PlaylistModel.clear_playlist_entries(existing['id'])
            created_playlist_id = existing['id']
        elif existing and conflict_mode == 'add':
            created_playlist_id = existing['id']
        elif existing:
            # 'new' — create with a unique suffix
            n = 2
            name = f"{playlist_name} ({n})"
            while PlaylistModel.get_playlist_by_name(name, owner_user_id):
                n += 1
                name = f"{playlist_name} ({n})"
            created_playlist_id = PlaylistModel.create_playlist(
                name, owner_user_id=owner_user_id)
        else:
            created_playlist_id = PlaylistModel.create_playlist(
                playlist_name, owner_user_id=owner_user_id)
    except Exception as e:  # noqa: BLE001
        return {'success': False, 'error': f'Failed to create playlist: {e}'}

    added_count = 0
    total_songs = len(songs)

    for i, song in enumerate(songs):
        file_path = song.get('file_path')
        if file_path:
            try:
                song_id = None
                if song.get('already_exists'):
                    relative_path = os.path.relpath(file_path, music_path)
                    existing_song = SongModel.get_song_by_path(relative_path)
                    if existing_song:
                        song_id = existing_song['id']
                        # Deduped download: enable the song on the importer's
                        # account instead of storing a second file copy.
                        _grant_import(owner_user_id, song_id)
                else:
                    from utils.scanner import enqueue_song_analysis
                    scanner = MusicScanner(music_path)
                    metadata = scanner.scan_single_file(file_path, analysis=False)
                    if metadata and metadata.get('id'):
                        song_id = metadata['id']
                        # Cross-source dedupe: reuse an existing song row (and
                        # delete the redundant file) instead of a duplicate.
                        from utils import dedupe
                        dup = dedupe.finalize_new_song(
                            file_path, song_id,
                            duration=metadata.get('duration'))
                        if dup:
                            song_id = dup[0]
                            _cleanup_unused_cover(music_path, song.get('cover_path'))
                            _grant_import(owner_user_id, song_id)
                        else:
                            _grant_import(owner_user_id, song_id)
                            _apply_cover_update(music_path, metadata, song.get('cover_path'))
                            enqueue_song_analysis(song_id)

                if song_id:
                    PlaylistModel.add_song_to_playlist(created_playlist_id, song_id)
                    added_count += 1
            except Exception as e:  # noqa: BLE001
                print(f"Error adding song to playlist: {e}")
                continue

        current_percent = 90 + int(((i + 1) / total_songs) * 10)
        on_progress(min(current_percent, 99), f'Adding to library: {song.get("title", "Unknown")}')

    # Default behaviour: end the download with a generated mosaic cover.
    on_progress(99, 'Generating playlist cover...')
    from utils.playlist_cover import generate_and_save_cover
    cover_path = generate_and_save_cover(
        created_playlist_id, songs, music_path,
        owner_user_id=owner_user_id)

    return {
        'success': True,
        'playlist_name': playlist_name,
        'playlist_id': created_playlist_id,
        'song_count': added_count,
        'cover_path': cover_path,
    }


def import_spotify_song(url, music_path, on_progress=None, conflict_mode=None,
                        owner_user_id=None):
    """Import a single song from a Spotify track link (matched on YouTube Music)."""
    from utils.spotify import SpotifyImporter
    from utils.metadata import MetadataSearcher
    from utils.youtube import YouTubeDownloader
    from utils.scanner import MusicScanner
    from models.song import SongModel

    on_progress = on_progress or _noop
    on_progress(10, 'Fetching track from Spotify...')

    importer = SpotifyImporter()
    track = importer.fetch_track(url)
    if not track.get('success'):
        return {'success': False, 'error': track.get('error', 'Failed to fetch Spotify track')}

    title = track['title']
    artist = track['artist']

    on_progress(30, 'Matching on YouTube Music...')
    searcher = MetadataSearcher()
    results = searcher.search(f'{title} {artist}', limit=5)
    if not results:
        return {'success': False, 'error': f'No YouTube Music match found for "{title}" by {artist}'}

    on_progress(50, 'Downloading audio...')
    downloader = YouTubeDownloader(music_path)
    video_id, result = download_best_spotify_match(downloader, title, artist, results)
    if not video_id:
        return {'success': False, 'error': 'No playable match found on YouTube Music'}

    if not result.get('success'):
        return {'success': False, 'error': result.get('error', 'Download failed')}

    if result.get('already_exists'):
        # Importer still needs to SEE an already-present song.
        try:
            rel = os.path.relpath(result.get('file_path'), music_path)
            existing = SongModel.get_song_by_path(rel)
            if existing:
                _grant_import(owner_user_id, existing['id'])
        except Exception as e:  # noqa: BLE001
            print(f"[import-jobs] grant-on-existing failed: {e}")
        return {
            'success': True,
            'already_exists': True,
            'title': result.get('title') or title,
            'artist': result.get('artist') or artist,
            'message': result.get('message', 'Song already exists in library'),
        }

    if result.get('file_path'):
        from utils.scanner import enqueue_song_analysis
        scanner = MusicScanner(music_path)
        metadata = scanner.scan_single_file(result['file_path'], analysis=False)
        if metadata and metadata.get('id'):
            # Cross-source dedupe: different file/encode of a song already on
            # the system → enable the existing song instead of keeping a copy.
            from utils import dedupe
            dup = dedupe.finalize_new_song(
                result['file_path'], metadata['id'],
                duration=metadata.get('duration'))
            if dup:
                existing_id, kind, score = dup
                _cleanup_unused_cover(music_path, result.get('cover_path'))
                _grant_import(owner_user_id, existing_id)
                return {
                    'success': True,
                    'already_exists': True,
                    'title': result.get('title') or title,
                    'artist': result.get('artist') or artist,
                    'message': f'Song already exists in library '
                               f'(matched by {kind}, {score:.0%} similar)',
                }
            _grant_import(owner_user_id, metadata['id'])
            _remember_video(metadata['id'], video_id)
            _apply_cover_update(music_path, metadata, result.get('cover_path'))
            enqueue_song_analysis(metadata['id'])

    on_progress(100, 'Done')
    return {
        'success': True,
        'title': result.get('title') or title,
        'artist': result.get('artist') or artist,
    }


def import_spotify_playlist(url, music_path, on_progress=None, conflict_mode='add',
                            owner_user_id=None, prefetched=None):
    """Import a Spotify playlist (each track matched + downloaded from YouTube Music).

    When ``prefetched`` is supplied as ``{'name': str, 'tracks': list}``, those
    pre-resolved tracks are imported directly without querying Spotify again
    (used for ephemeral private-playlist imports so credentials are never saved).
    """
    from utils.spotify import SpotifyImporter
    from utils.metadata import MetadataSearcher
    from utils.youtube import YouTubeDownloader
    from utils.scanner import MusicScanner
    from models.song import SongModel
    from models.playlist import PlaylistModel

    on_progress = on_progress or _noop
    conflict_mode = conflict_mode or 'add'

    if isinstance(prefetched, dict) and prefetched.get('tracks'):
        playlist_name = (prefetched.get('name') or 'Imported Playlist').strip() or 'Imported Playlist'
        tracks = prefetched['tracks']
        on_progress(3, f'Preparing "{playlist_name}" ({len(tracks)} tracks)...')
    else:
        on_progress(2, 'Fetching playlist from Spotify...')
        importer = SpotifyImporter()
        playlist_data = importer.fetch_playlist(url)
        if not playlist_data.get('success'):
            return {'success': False, 'error': playlist_data.get('error', 'Failed to fetch Spotify playlist')}

        playlist_name = playlist_data['name']
        tracks = playlist_data['tracks']

    total = len(tracks)
    if total == 0:
        return {'success': False, 'error': 'No playable tracks found in this playlist.'}

    searcher = MetadataSearcher()
    downloader = YouTubeDownloader(music_path)

    try:
        existing = PlaylistModel.get_playlist_by_name(
            playlist_name, owner_user_id)
        if existing and conflict_mode == 'override':
            PlaylistModel.clear_playlist_entries(existing['id'])
            created_playlist_id = existing['id']
        elif existing and conflict_mode == 'add':
            created_playlist_id = existing['id']
        elif existing:
            n = 2
            name = f"{playlist_name} ({n})"
            while PlaylistModel.get_playlist_by_name(name, owner_user_id):
                n += 1
                name = f"{playlist_name} ({n})"
            created_playlist_id = PlaylistModel.create_playlist(
                name, owner_user_id=owner_user_id)
        else:
            created_playlist_id = PlaylistModel.create_playlist(
                playlist_name, owner_user_id=owner_user_id)
    except Exception as e:  # noqa: BLE001
        return {'success': False, 'error': f'Failed to create playlist: {e}'}

    added_count = 0
    failed_count = 0
    cover_songs = []

    for i, track in enumerate(tracks):
        title = track['title']
        artist = track['artist']
        percent = 5 + int((i / total) * 90) if total else 5
        on_progress(percent, f'[{i + 1}/{total}] Searching: {title} - {artist}')

        try:
            results = searcher.search(f'{title} {artist}', limit=5)
            if not results:
                failed_count += 1
                continue

            video_id, song_result = download_best_spotify_match(downloader, title, artist, results)
            if not video_id or not song_result.get('success') or not song_result.get('file_path'):
                failed_count += 1
                continue

            song_id = None
            file_path = song_result['file_path']
            if song_result.get('already_exists'):
                relative_path = os.path.relpath(file_path, music_path)
                existing_song = SongModel.get_song_by_path(relative_path)
                if existing_song:
                    song_id = existing_song['id']
                    # Deduped download: enable on the importer's account.
                    _grant_import(owner_user_id, song_id)
            else:
                from utils.scanner import enqueue_song_analysis
                scanner = MusicScanner(music_path)
                metadata = scanner.scan_single_file(file_path, analysis=False)
                if metadata and metadata.get('id'):
                    song_id = metadata['id']
                    # Cross-source dedupe: reuse an existing song row (and
                    # delete the redundant file) instead of a duplicate.
                    from utils import dedupe
                    dup = dedupe.finalize_new_song(
                        file_path, song_id,
                        duration=metadata.get('duration'))
                    if dup:
                        song_id = dup[0]
                        _cleanup_unused_cover(music_path, song_result.get('cover_path'))
                        _grant_import(owner_user_id, song_id)
                    else:
                        _grant_import(owner_user_id, song_id)
                        _apply_cover_update(music_path, metadata, song_result.get('cover_path'))
                        enqueue_song_analysis(song_id)

            if song_id:
                PlaylistModel.add_song_to_playlist(created_playlist_id, song_id)
                added_count += 1
                cover_songs.append({'cover_path': song_result.get('cover_path')})
            else:
                failed_count += 1
        except Exception as e:  # noqa: BLE001
            print(f"Error importing Spotify track '{title}': {e}")
            failed_count += 1
            continue

    # Default behaviour: end the download with a generated mosaic cover.
    on_progress(99, 'Generating playlist cover...')
    from utils.playlist_cover import generate_and_save_cover
    cover_path = generate_and_save_cover(
        created_playlist_id, cover_songs, music_path,
        owner_user_id=owner_user_id)

    on_progress(98, 'Finalizing playlist...')
    return {
        'success': True,
        'playlist_name': playlist_name,
        'playlist_id': created_playlist_id,
        'song_count': added_count,
        'failed_count': failed_count,
        'cover_path': cover_path,
    }


# Dispatch table keyed by (source, kind) -> handler.
IMPORT_HANDLERS = {
    ('youtube', 'song'): import_youtube_song,
    ('youtube', 'playlist'): import_youtube_playlist,
    ('spotify', 'song'): import_spotify_song,
    ('spotify', 'playlist'): import_spotify_playlist,
}
