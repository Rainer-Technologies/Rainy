import os
import hashlib
import json
import subprocess
import tempfile
from datetime import datetime
from types import SimpleNamespace
from mutagen import File as MutagenFile
from mutagen.mp3 import MP3
from mutagen.flac import FLAC
from mutagen.oggvorbis import OggVorbis
from mutagen.mp4 import MP4
from mutagen.wave import WAVE
from config import Config


def normalize_artist(raw):
    """Deduplicate a comma-separated artist string (case-insensitive, preserve order)."""
    if not raw or not str(raw).strip():
        return 'Unknown Artist'
    seen = set()
    out = []
    for part in str(raw).split(','):
        name = part.strip()
        if not name:
            continue
        key = name.lower()
        if key not in seen:
            seen.add(key)
            out.append(name)
    return ', '.join(out) if out else 'Unknown Artist'


# Containers mutagen can't read; their tags, duration and cover come from ffprobe.
MATROSKA_FORMATS = {'.mkv'}

# Matroska tag names -> the easy-tag keys _get_tag looks up.
_MATROSKA_TAG_ALIASES = {
    'date_released': 'date',
    'date_recorded': 'date',
    'part_number': 'tracknumber',
    'track': 'tracknumber',
}


def _ffprobe(file_path):
    """ffprobe's format + streams JSON for a file, or None."""
    try:
        out = subprocess.run(
            ['ffprobe', '-v', 'quiet', '-print_format', 'json',
             '-show_format', '-show_streams', file_path],
            capture_output=True, timeout=30, check=True).stdout
        return json.loads(out)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


class _MatroskaTags(dict):
    """Easy-tag dict with a mutagen-style `.info.length`."""
    info = None


def _probe_matroska(file_path):
    """Read a Matroska file's tags and duration via ffprobe.

    Returns a mutagen-like object (a dict of lowercase tag -> [value] with
    `.info.length`) so _extract_metadata can treat it like an easy-tag file,
    or None when ffprobe is missing or the file has no audio.
    """
    probe = _ffprobe(file_path)
    if not probe or not any(s.get('codec_type') == 'audio' for s in probe.get('streams', [])):
        return None
    fmt = probe.get('format', {})
    tags = {}
    for key, value in (fmt.get('tags') or {}).items():
        key = key.lower()
        tags.setdefault(_MATROSKA_TAG_ALIASES.get(key, key), [value])
    audio = _MatroskaTags(tags)
    try:
        audio.info = SimpleNamespace(length=float(fmt.get('duration', 0)))
    except (TypeError, ValueError):
        audio.info = SimpleNamespace(length=0)
    return audio


def _is_cover_candidate(stream):
    if (stream.get('disposition') or {}).get('attached_pic'):
        return True
    mimetype = (stream.get('tags') or {}).get('mimetype', '')
    return stream.get('codec_type') == 'attachment' and mimetype.startswith('image/')


def _matroska_cover(file_path):
    """(image bytes, mime) of a Matroska file's cover attachment, or (None, None).

    ffmpeg exposes JPEG/PNG/GIF/TIFF/BMP attachments as attached-picture video
    streams (copied out with -map), but leaves the rest - like the cover.webp
    yt-dlp embeds - as plain attachments, which are dumped with -dump_attachment.
    An attachment named cover.* wins over other images.
    """
    probe = _ffprobe(file_path)
    images = [s for s in (probe or {}).get('streams', []) if _is_cover_candidate(s)]
    if not images:
        return None, None
    stream = min(images, key=lambda s: not (s.get('tags') or {}).get('filename', '').lower().startswith('cover'))
    try:
        if stream.get('codec_type') == 'attachment':
            with tempfile.TemporaryDirectory() as tmp:
                out = os.path.join(tmp, 'cover')
                subprocess.run(
                    ['ffmpeg', '-v', 'error', f"-dump_attachment:{stream['index']}", out,
                     '-i', file_path, '-t', '0', '-f', 'null', '-'],
                    capture_output=True, timeout=30, check=True)
                with open(out, 'rb') as f:
                    data = f.read()
        else:
            data = subprocess.run(
                ['ffmpeg', '-v', 'error', '-i', file_path, '-map', f"0:{stream['index']}",
                 '-c', 'copy', '-f', 'image2pipe', '-'],
                capture_output=True, timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None, None
    if not data:
        return None, None
    mime = (stream.get('tags') or {}).get('mimetype')
    if not mime:
        mime = 'image/png' if stream.get('codec_name') == 'png' else 'image/jpeg'
    return data, mime


def enqueue_song_analysis(song_id):
    """Queue background enrichment, light show, and lyrics analysis for a permanent song.

    Best-effort: never raises.
    """
    try:
        from models.enrichment_job import EnrichmentJobModel
        from utils import enrichment_worker
        EnrichmentJobModel.enqueue_song(song_id)
        enrichment_worker.notify()
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue enrichment for song {song_id}: {e}")

    try:
        from utils import lightshow_worker
        lightshow_worker.enqueue_song(song_id)
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue lightshow for song {song_id}: {e}")

    try:
        from utils import lyrics_worker
        lyrics_worker.enqueue_song(song_id)
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue lyrics for song {song_id}: {e}")


def _enqueue_backfill_analysis():
    """Queue a single backfill job per ML worker after a bulk folder scan."""
    try:
        from models.enrichment_job import EnrichmentJobModel
        from utils import enrichment_worker
        EnrichmentJobModel.enqueue_backfill()
        enrichment_worker.notify()
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue enrichment backfill: {e}")

    try:
        from models.lightshow_job import LightshowJobModel
        from utils import lightshow_worker
        LightshowJobModel.enqueue_backfill()
        lightshow_worker.notify()
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue lightshow backfill: {e}")

    try:
        from models.lyrics_job import LyricsJobModel
        from utils import lyrics_worker
        LyricsJobModel.enqueue_backfill()
        lyrics_worker.notify()
    except Exception as e:  # noqa: BLE001
        print(f"[scanner] failed to queue lyrics backfill: {e}")


class MusicScanner:
    def __init__(self, music_path):
        self.music_path = music_path
        self.supported_formats = Config.SUPPORTED_FORMATS
    
    def _skip_radio_dir(self, root, dirs):
        """Keep os.walk out of the radio download folder: those files are
        not library songs (yet) and must never be picked up by a scan."""
        if os.path.normpath(root) == os.path.normpath(self.music_path) \
                and Config.RADIO_DIR in dirs:
            dirs.remove(Config.RADIO_DIR)

    def scan(self):
        """Scan the music directory and return a list of songs with metadata."""
        songs = []
        
        for root, dirs, files in os.walk(self.music_path):
            self._skip_radio_dir(root, dirs)
            for filename in files:
                ext = os.path.splitext(filename)[1].lower()
                if ext in self.supported_formats:
                    full_path = os.path.join(root, filename)
                    relative_path = os.path.relpath(full_path, self.music_path)
                    
                    metadata = self._extract_metadata(full_path, filename)
                    metadata['id'] = relative_path.replace('\\', '/')
                    metadata['path'] = relative_path.replace('\\', '/')
                    
                    songs.append(metadata)
        
        # Sort by artist, then album, then track number
        songs.sort(key=lambda x: (
            x.get('artist', '').lower(),
            x.get('album', '').lower(),
            x.get('track', 0)
        ))
        
        return songs
    
    def scan_to_database(self, full_scan=False):
        """
        Scan music directory and save results to database.
        
        Args:
            full_scan: If True, re-read the tags of every file (modified or
                      not). If False, only add new files and update modified
                      ones. Either way rows are updated in place, so song ids
                      and everything keyed on them (playlists, ratings,
                      history, per-account library access) survive.
        
        Returns:
            dict with scan statistics (files_found, files_added, files_updated, files_removed)
        """
        from models.song import SongModel, ScanHistoryModel
        
        scan_type = 'full' if full_scan else 'quick'
        scan_id = ScanHistoryModel.start_scan(scan_type)
        
        stats = {
            'files_found': 0,
            'files_added': 0,
            'files_updated': 0,
            'files_removed': 0
        }
        
        try:
            existing_songs = SongModel.get_songs_with_file_info()
            found_paths = set()
            added_song_ids = []
            
            # Scan the music directory
            for root, dirs, files in os.walk(self.music_path):
                self._skip_radio_dir(root, dirs)
                for filename in files:
                    ext = os.path.splitext(filename)[1].lower()
                    if ext in self.supported_formats:
                        full_path = os.path.join(root, filename)
                        relative_path = os.path.relpath(full_path, self.music_path).replace('\\', '/')
                        
                        stats['files_found'] += 1
                        found_paths.add(relative_path)
                        
                        # Get file info
                        try:
                            file_stat = os.stat(full_path)
                            file_size = file_stat.st_size
                            file_modified = datetime.fromtimestamp(file_stat.st_mtime)
                        except OSError:
                            file_size = None
                            file_modified = None
                        
                        # Check if file needs to be added or updated
                        if relative_path in existing_songs:
                            # Check if file was modified
                            existing = existing_songs[relative_path]
                            existing_modified = existing.get('file_modified')
                            
                            # Compare modification times (a full scan
                            # re-reads every file regardless).
                            if full_scan or (existing_modified and file_modified):
                                if full_scan or file_modified > existing_modified:
                                    # File was modified, update it
                                    metadata = self._extract_metadata(full_path, filename)
                                    metadata['path'] = relative_path
                                    metadata['file_size'] = file_size
                                    metadata['file_modified'] = file_modified
                                    # Preserve existing manual metadata when extractor returns defaults/empties
                                    existing_row = SongModel.get_song_by_path(relative_path)
                                    if existing_row:
                                        default_title = os.path.splitext(filename)[0]
                                        if not metadata.get('title') or str(metadata.get('title')).strip() == '':
                                            metadata['title'] = existing_row.get('title')
                                        elif str(metadata.get('title')).strip() == default_title and existing_row.get('title'):
                                            metadata['title'] = existing_row.get('title')
                                        
                                        if not metadata.get('artist') or metadata.get('artist') == 'Unknown Artist':
                                            metadata['artist'] = existing_row.get('artist') or metadata.get('artist')
                                        
                                        if not metadata.get('album') or metadata.get('album') == 'Unknown Album':
                                            metadata['album'] = existing_row.get('album') or metadata.get('album')
                                        
                                        if metadata.get('track', 0) in (None, 0) and existing_row.get('track_number') is not None:
                                            try:
                                                metadata['track'] = int(existing_row.get('track_number'))
                                            except (TypeError, ValueError):
                                                pass
                                        
                                        if metadata.get('year') is None:
                                            metadata['year'] = existing_row.get('year')
                                        
                                        if metadata.get('genre') is None:
                                            metadata['genre'] = existing_row.get('genre')
                                        
                                        if not metadata.get('cover_path'):
                                            metadata['cover_path'] = existing_row.get('cover_path')
                                    
                                    SongModel.update_song(relative_path, metadata)
                                    stats['files_updated'] += 1
                        else:
                            # New file, add it
                            metadata = self._extract_metadata(full_path, filename)
                            metadata['path'] = relative_path
                            metadata['file_size'] = file_size
                            metadata['file_modified'] = file_modified
                            song_id = SongModel.add_song(metadata)
                            stats['files_added'] += 1
                            added_song_ids.append(song_id)
                            # Scanned songs go to the admin library; regular
                            # accounts get them once a sysadmin publishes them.
                            try:
                                from models.library_access import LibraryAccessModel
                                LibraryAccessModel.on_scan_added([song_id])
                            except Exception:
                                pass
            
            # Remove songs that no longer exist on disk
            if existing_songs:
                for path in existing_songs:
                    # Radio downloads live in a folder the walk skips.
                    if path.startswith(Config.RADIO_DIR + '/'):
                        continue
                    if path not in found_paths:
                        SongModel.delete_song(path)
                        stats['files_removed'] += 1

            # Queue background ML analysis after the walk completes. When a bulk
            # scan adds more than 5 songs, submit 1 backfill job per worker
            # instead of 3*N individual song jobs mid-walk.
            if added_song_ids:
                if len(added_song_ids) > 5:
                    _enqueue_backfill_analysis()
                else:
                    for sid in added_song_ids:
                        enqueue_song_analysis(sid)
            
            # Mark scan as completed
            ScanHistoryModel.complete_scan(
                scan_id,
                stats['files_found'],
                stats['files_added'],
                stats['files_updated'],
                stats['files_removed']
            )
            
            return stats
            
        except Exception as e:
            # Mark scan as failed
            ScanHistoryModel.fail_scan(scan_id, str(e))
            raise
    
    def _extract_metadata(self, file_path, filename):
        """Extract metadata from an audio file."""
        metadata = {
            'title': os.path.splitext(filename)[0],
            'artist': 'Unknown Artist',
            'album': 'Unknown Album',
            'duration': 0,
            'track': 0,
            'year': None,
            'genre': None
        }
        
        try:
            if os.path.splitext(file_path)[1].lower() in MATROSKA_FORMATS:
                audio = _probe_matroska(file_path)
            else:
                audio = MutagenFile(file_path, easy=True)
            
            if audio is None:
                return metadata
            
            # Try to get duration
            if hasattr(audio, 'info') and hasattr(audio.info, 'length'):
                metadata['duration'] = int(audio.info.length)
            
            # Extract common tags
            if audio:
                metadata['title'] = self._get_tag(audio, 'title', metadata['title'])
                raw_artist = self._get_tag(audio, 'artist', metadata['artist'])
                metadata['artist'] = normalize_artist(raw_artist)
                metadata['album'] = self._get_tag(audio, 'album', metadata['album'])
                # Drop placeholder genres (YouTube categories like
                # "People & Blogs", iTunes' "Music") so enrichment fills a real one.
                from models.song_metadata import clean_genre
                metadata['genre'] = clean_genre(self._get_tag(audio, 'genre', None))
                metadata['year'] = self._get_tag(audio, 'date', None)
                
                # Track number handling
                track = self._get_tag(audio, 'tracknumber', '0')
                if track:
                    # Handle format like "1/12"
                    if '/' in str(track):
                        track = str(track).split('/')[0]
                    try:
                        metadata['track'] = int(track)
                    except (ValueError, TypeError):
                        metadata['track'] = 0
        
        except Exception as e:
            # If metadata extraction fails, use filename-based metadata
            print(f"Warning: Could not extract metadata from {file_path}: {e}")
        
        # Extract embedded cover art
        try:
            cover_path = self._extract_cover_art(file_path)
            if cover_path:
                metadata['cover_path'] = cover_path
        except Exception as e:
            print(f"Warning: Could not extract cover art from {file_path}: {e}")
        
        return metadata
    
    def _extract_cover_art(self, file_path):
        """Extract embedded cover art from an audio file and save it to the covers directory.
        
        Supports ID3 APIC (MP3), FLAC pictures, MP4 covr atoms, OGG metadata blocks,
        and Matroska cover attachments.
        Returns a relative path like 'covers/<hash>.jpg' or None if no art is found.
        """
        image_data = None
        mime = 'image/jpeg'
        
        ext = os.path.splitext(file_path)[1].lower()
        
        if ext in MATROSKA_FORMATS:
            audio = None
            image_data, mime = _matroska_cover(file_path)
        else:
            audio = MutagenFile(file_path)
            if audio is None:
                return None
        
        if ext == '.mp3' or ext == '.wav':
            # ID3 APIC frames
            if hasattr(audio, 'tags') and audio.tags:
                for key in audio.tags:
                    if key.startswith('APIC'):
                        apic = audio.tags[key]
                        image_data = apic.data
                        mime = apic.mime or 'image/jpeg'
                        break
        
        elif ext == '.flac':
            # FLAC pictures
            if hasattr(audio, 'pictures') and audio.pictures:
                pic = audio.pictures[0]
                image_data = pic.data
                mime = pic.mime or 'image/jpeg'
        
        elif ext in ('.m4a', '.mp4', '.aac'):
            # MP4 covr atom
            if hasattr(audio, 'tags') and audio.tags:
                covr = audio.tags.get('covr')
                if covr:
                    image_data = bytes(covr[0])
                    # Detect format from magic bytes
                    if image_data[:8] == b'\x89PNG\r\n\x1a\n':
                        mime = 'image/png'
                    elif image_data[:4] == b'RIFF':
                        mime = 'image/webp'
                    else:
                        mime = 'image/jpeg'
        
        elif ext in ('.ogg', '.opus'):
            # OGG/Opus metadata_block_picture (base64-encoded)
            if hasattr(audio, 'tags') and audio.tags:
                import base64 as b64
                pictures = audio.tags.get('metadata_block_picture')
                if pictures:
                    from mutagen.flac import Picture
                    pic = Picture(b64.b64decode(pictures[0]))
                    image_data = pic.data
                    mime = pic.mime or 'image/jpeg'
        
        if not image_data:
            return None
        
        # Determine file extension from MIME type
        ext_map = {
            'image/jpeg': '.jpg',
            'image/png': '.png',
            'image/webp': '.webp',
            'image/gif': '.gif',
        }
        img_ext = ext_map.get(mime, '.jpg')
        
        # Use hash of the audio file path as the cover filename for uniqueness
        relative_audio = os.path.relpath(file_path, self.music_path).replace('\\', '/')
        cover_filename = hashlib.md5(relative_audio.encode()).hexdigest()
        
        # Save to covers directory
        covers_dir = os.path.join(self.music_path, 'covers')
        os.makedirs(covers_dir, exist_ok=True)
        
        cover_filepath = os.path.join(covers_dir, f"{cover_filename}{img_ext}")
        
        # Skip writing if the file already exists with the same content
        if os.path.isfile(cover_filepath):
            try:
                with open(cover_filepath, 'rb') as f:
                    if f.read() == image_data:
                        return os.path.join('covers', f"{cover_filename}{img_ext}").replace('\\', '/')
            except OSError:
                pass
        
        with open(cover_filepath, 'wb') as f:
            f.write(image_data)
        
        return os.path.join('covers', f"{cover_filename}{img_ext}").replace('\\', '/')
    
    def _get_tag(self, audio, tag_name, default=None):
        """Safely get a tag value from audio metadata.

        For `artist` we join *all* list entries with ', ' so multi-artist
        collaborations (multiple ARTIST frames / TPE1 values) are preserved.
        Callers are expected to de-duplicate the resulting comma-separated
        string via normalize_artist().
        """
        try:
            if tag_name in audio:
                value = audio[tag_name]
                if isinstance(value, list) and len(value) > 0:
                    # Join every non-empty entry instead of silently dropping
                    # all but the first — otherwise collaborations lose artists
                    # and duplicate frames are not visible for deduplication.
                    parts = [str(v).strip() for v in value if str(v).strip()]
                    if parts:
                        return ', '.join(parts)
                elif value is not None:
                    return str(value)
        except:
            pass
        return default
    
    def scan_single_file(self, file_path, analysis=True, transient=False):
        """Scan a single file and add it to the database.

        analysis=False queues no background jobs (enrichment, light show,
        lyrics); callers that run dedupe first can call
        ``enqueue_song_analysis(song_id)`` once the song is confirmed kept.
        transient=True inserts the song already marked ``transient = 1`` and
        skips heavy ML analysis until the song is promoted into the library.
        """
        from models.song import SongModel
        
        if not os.path.isfile(file_path):
            return None
        
        filename = os.path.basename(file_path)
        relative_path = os.path.relpath(file_path, self.music_path).replace('\\', '/')
        
        # Get file info
        try:
            file_stat = os.stat(file_path)
            file_size = file_stat.st_size
            file_modified = datetime.fromtimestamp(file_stat.st_mtime)
        except OSError:
            file_size = None
            file_modified = None
        
        # Extract metadata
        metadata = self._extract_metadata(file_path, filename)
        metadata['path'] = relative_path
        metadata['file_size'] = file_size
        metadata['file_modified'] = file_modified
        
        # Add to database and get the song ID. Transient radio tracks are
        # inserted already flagged transient=1 so they never momentarily appear
        # as permanent library rows.
        if transient:
            from models.database import Database
            raw_artist = normalize_artist(metadata.get('artist', 'Unknown Artist'))
            song_id = Database.execute_query(
                """
                INSERT INTO songs (file_path, title, artist, album, duration,
                                   track_number, year, genre, cover_path,
                                   file_size, file_modified, transient)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 1)
                """,
                (
                    metadata['path'],
                    metadata['title'],
                    raw_artist,
                    metadata.get('album', 'Unknown Album'),
                    metadata.get('duration', 0),
                    metadata.get('track', 0),
                    metadata.get('year'),
                    metadata.get('genre'),
                    metadata.get('cover_path'),
                    metadata.get('file_size'),
                    metadata.get('file_modified'),
                ),
            )
        else:
            song_id = SongModel.add_song(metadata)
        metadata['id'] = song_id
        if not analysis or transient:
            return metadata

        enqueue_song_analysis(song_id)
        return metadata
    
    def format_duration(self, seconds):
        """Format duration in seconds to MM:SS format."""
        if not seconds:
            return "0:00"
        minutes = int(seconds // 60)
        secs = int(seconds % 60)
        return f"{minutes}:{secs:02d}"

