"""YouTube downloader utility for importing music from YouTube/YouTube Music."""

import os
import re
import time
import hashlib
import requests
from urllib.parse import parse_qs, urlsplit

from utils import ytdlp_manager as ytdlp
from utils import youtube_cookies

# yt-dlp is only ever used for YouTube here. Without this, its generic
# extractor would fetch any address it is given, the local network included.
YOUTUBE_EXTRACTORS = ['youtube.*']

_YOUTUBE_HOSTS = {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'}


def youtube_playlist_url(url):
    """The address of the YouTube (Music) playlist that url links to, or None.

    Playlist links come from users, so the address is rebuilt from the ids in
    the link instead of being passed on as it was typed.
    """
    if not isinstance(url, str):
        return None
    url = url.strip()
    if not re.match(r'[a-z][a-z0-9+.-]*://', url, re.IGNORECASE):
        url = f'https://{url}'  # "youtube.com/playlist?list=..."
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return None
    if parts.scheme not in ('http', 'https'):
        return None

    query = parse_qs(parts.query)
    path = parts.path.rstrip('/')
    playlist_id = query.get('list', [''])[0]
    video_id = query.get('v', [''])[0]
    if host in ('youtu.be', 'www.youtu.be'):
        host, video_id = 'www.youtube.com', path[1:]
    elif host not in _YOUTUBE_HOSTS or path not in ('/playlist', '/watch'):
        return None
    elif path == '/playlist':
        video_id = ''
    if not re.fullmatch(r'[A-Za-z0-9_-]+', playlist_id):
        return None
    if not video_id:
        return f'https://{host}/playlist?list={playlist_id}'
    if not re.fullmatch(r'[A-Za-z0-9_-]+', video_id):
        return None
    # Kept: some lists (YouTube's own mixes) only open from one of their videos.
    return f'https://{host}/watch?v={video_id}&list={playlist_id}'


class YouTubeDownloader:
    MAX_RETRIES = 3
    RETRY_DELAY = 2  # seconds, doubles each attempt

    def __init__(self, music_path):
        self.music_path = music_path
        self._last_op_used_cookies = False

    def _retry_ydl(self, ydl_opts, urls, label="download", prefer_cookies=False):
        """Run a yt-dlp download with up to MAX_RETRIES attempts.

        If the failure looks like "yt-dlp is outdated" (403, missing formats,
        signature/challenge errors) yt-dlp is upgraded on the spot and the
        download gets one extra attempt with the new version. If YouTube asks
        for age confirmation / login and YouTube cookies are configured, the
        download retries immediately with those cookies.

        Returns (success: bool, error: str | None).
        """
        return self._with_retries(
            lambda use_cookies: self._do_download(ydl_opts, urls, use_cookies=use_cookies),
            label,
            prefer_cookies=prefer_cookies,
        )

    @staticmethod
    def _with_cookie_opt(ydl_opts, use_cookies):
        opts = {**ydl_opts, 'allowed_extractors': YOUTUBE_EXTRACTORS}
        if use_cookies and 'cookiefile' not in opts and 'cookiesfrombrowser' not in opts:
            buf = youtube_cookies.cookiefile_buffer()
            if buf is not None:
                opts['cookiefile'] = buf
        return opts

    @classmethod
    def _do_download(cls, ydl_opts, urls, use_cookies=False):
        opts = cls._with_cookie_opt(ydl_opts, use_cookies)
        with ytdlp.YoutubeDL(opts) as ydl:
            # Blank `genre` before FFmpegMetadata runs. With no genre, yt-dlp
            # falls back to the video's YouTube category ("People & Blogs",
            # "Education", ...) or even its hashtags and writes that as the
            # genre tag. An empty string stops the fallback and writes nothing,
            # leaving the genre to enrichment. Imported here so it comes from
            # the same (possibly hot-reloaded) yt_dlp the YoutubeDL was built from.
            from yt_dlp.postprocessor import MetadataParserPP
            ydl.add_post_processor(MetadataParserPP(
                ydl, [(MetadataParserPP.Actions.INTERPRET, '', '(?P<genre>)')],
            ), when='pre_process')
            ydl.download(urls)
        return True

    def _audio_ydl_opts(self, base_filename):
        """yt-dlp options for downloading one track as a tagged 320k mp3.

        Metadata + thumbnail are baked into the file (equivalent to
        --embed-metadata --embed-thumbnail) so a full rescan still recovers
        title/artist/cover from the file itself.
        Order: extract audio -> add metadata -> embed thumbnail.
        """
        return {
            'format': 'bestaudio/best',
            'postprocessors': [
                {
                    'key': 'FFmpegExtractAudio',
                    'preferredcodec': 'mp3',
                    'preferredquality': '320',
                },
                {'key': 'FFmpegMetadata', 'add_metadata': True},
                {'key': 'EmbedThumbnail', 'already_have_thumbnail': False},
            ],
            'postprocessor_args': {'ffmpeg': ['-threads', '2']},
            'outtmpl': os.path.join(self.music_path, f"{base_filename}.%(ext)s"),
            'writethumbnail': True,
            'quiet': True,
            'no_warnings': True,
        }

    def download_radio_track(self, video_id, dest_dir):
        """Download one track for the song radio into dest_dir.

        Speed matters here (the radio fetches a few songs ahead of
        playback), so it takes YouTube's native AAC stream as-is instead of
        transcoding to mp3: about 2s per song. Tags and cover are embedded
        like a normal import, so the file stands on its own if kept.

        Returns {'success', 'file_path'} or {'success': False, 'error'}.
        """
        os.makedirs(dest_dir, exist_ok=True)
        ydl_opts = {
            'format': 'bestaudio[ext=m4a]/bestaudio/best',
            'postprocessors': [
                # A no-op copy for m4a; converts the rare track without one.
                {'key': 'FFmpegExtractAudio', 'preferredcodec': 'm4a'},
                {'key': 'FFmpegMetadata', 'add_metadata': True},
                {'key': 'EmbedThumbnail', 'already_have_thumbnail': False},
            ],
            'postprocessor_args': {'ffmpeg': ['-threads', '2']},
            'outtmpl': os.path.join(dest_dir, f"{video_id}.%(ext)s"),
            'writethumbnail': True,
            'quiet': True,
            'no_warnings': True,
        }
        url = f"https://music.youtube.com/watch?v={video_id}"
        ok, err = self._retry_ydl(ydl_opts, [url], label="radio download")
        if not ok:
            return {'success': False, 'error': err or 'Download failed'}
        file_path = os.path.join(dest_dir, f"{video_id}.m4a")
        if not os.path.isfile(file_path):
            return {'success': False, 'error': 'Downloaded file not found'}
        return {'success': True, 'file_path': file_path}

    def _retry_extract_info(self, url, ydl_opts=None, label="info extraction"):
        """Extract video/playlist info with retries (and update-on-failure).

        Returns (info_dict | None, error: str | None).
        """
        if ydl_opts is None:
            ydl_opts = {'quiet': True, 'no_warnings': True}

        def run(use_cookies):
            opts = self._with_cookie_opt(ydl_opts, use_cookies)
            with ytdlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=False)

        result, err = self._with_retries(run, label)
        return (result if err is None else None), err

    def _with_retries(self, fn, label, prefer_cookies=False):
        last_error = None
        updated = False
        use_cookies = bool(
            (prefer_cookies and youtube_cookies.has_cookies())
            or youtube_cookies.should_use_by_default()
        )
        attempt = 0
        max_attempts = self.MAX_RETRIES
        self._last_op_used_cookies = False
        while attempt < max_attempts:
            attempt += 1
            try:
                result = fn(use_cookies)
                self._last_op_used_cookies = use_cookies
                if use_cookies:
                    youtube_cookies.record_success()
                return result, None
            except Exception as e:
                last_error = str(e)
                if (
                    not use_cookies
                    and youtube_cookies.should_retry_with_cookies(last_error)
                    and youtube_cookies.has_cookies()
                ):
                    print(f"⚠️  YouTube {label} requires authentication — retrying with configured YouTube cookies…")
                    use_cookies = True
                    max_attempts += 1
                    continue

                if use_cookies and youtube_cookies.should_retry_with_cookies(last_error):
                    youtube_cookies.record_auth_failure(last_error)
                    if youtube_cookies.is_age_restricted_error(last_error):
                        print(f"❌ YouTube {label} rejected configured cookies (age/auth): {last_error}")
                        break

                if (
                    not use_cookies
                    and youtube_cookies.is_age_restricted_error(last_error)
                    and not youtube_cookies.has_cookies()
                ):
                    print(f"❌ YouTube {label} is age-restricted and no YouTube cookies are configured: {last_error}")
                    last_error = (
                        f"{last_error} (Configure YouTube cookies in Settings → Maintenance "
                        f"to download age-restricted tracks.)"
                    )
                    break

                if not updated and ytdlp.looks_outdated(last_error):
                    print(f"⚠️  YouTube {label} failed with an 'outdated yt-dlp' error: {last_error}")
                    if ytdlp.update_on_failure(last_error):
                        print("   yt-dlp updated — retrying with the new version…")
                        updated = True
                        max_attempts += 1
                        continue
                if attempt < max_attempts:
                    delay = self.RETRY_DELAY * (2 ** (attempt - 1))
                    print(f"⚠️  YouTube {label} failed (attempt {attempt}/{max_attempts}): {last_error}")
                    print(f"   Retrying in {delay}s…")
                    time.sleep(delay)
                else:
                    print(f"❌ YouTube {label} failed after {attempt} attempts: {last_error}")
        return None, last_error

    def download(self, url):
        """
        Download audio from a YouTube URL.
        
        Args:
            url: YouTube or YouTube Music URL
            
        Returns:
            dict with success status, file_path, title, artist, cover_path
        """
        try:
            import yt_dlp
        except ImportError:
            return {
                'success': False,
                'error': 'yt-dlp not installed. Please run: pip install yt-dlp'
            }
        
        if not self._is_valid_youtube_url(url):
            return {
                'success': False,
                'error': 'Invalid YouTube URL'
            }
        
        try:
            # First extract info to get metadata and thumbnail (with retries)
            info, err = self._retry_extract_info(url, label="info extraction")
            if info is None:
                return {'success': False, 'error': f'Failed to extract video info: {err}'}
            needed_cookies = self._last_op_used_cookies
            
            title = info.get('title', 'Unknown Title')
            artist = info.get('artist') or info.get('uploader', 'Unknown Artist')
            
            # Extract video ID and construct thumbnail URL (more reliable than info.get('thumbnail'))
            video_id = self._extract_video_id(url)
            thumbnail_url = f"https://img.youtube.com/vi/{video_id}/maxresdefault.jpg" if video_id else None
            
            # Clean filename - include artist in filename
            safe_title = self._sanitize_filename(title)
            safe_artist = self._sanitize_filename(artist)
            base_filename = f"{safe_title} - {safe_artist}"
            output_path = os.path.join(self.music_path, f"{base_filename}.mp3")
            
            # Check if file already exists (duplicate detection)
            if os.path.exists(output_path):
                return {
                    'success': True,
                    'already_exists': True,
                    'file_path': output_path,
                    'title': title,
                    'artist': artist,
                    'message': f'Song "{title}" by {artist} already exists in your library'
                }
            
            # Also check for other audio formats
            for ext in ['.m4a', '.webm', '.opus', '.flac']:
                check_path = os.path.join(self.music_path, f"{base_filename}{ext}")
                if os.path.exists(check_path):
                    return {
                        'success': True,
                        'already_exists': True,
                        'file_path': check_path,
                        'title': title,
                        'artist': artist,
                        'message': f'Song "{title}" by {artist} already exists in your library'
                    }
            
            # Download thumbnail to covers folder
            cover_path = None
            if thumbnail_url:
                cover_path = self._download_thumbnail(thumbnail_url, base_filename)
            
            ydl_opts = self._audio_ydl_opts(base_filename)
            
            # Download audio (with retries; reuse cookies straight away if info needed them)
            ok, dl_err = self._retry_ydl(
                ydl_opts, [url], label=f"download \"{title}\"", prefer_cookies=needed_cookies)
            if not ok:
                return {'success': False, 'error': f'Download failed after {self.MAX_RETRIES} attempts: {dl_err}'}
            
            # Find the downloaded file
            if os.path.exists(output_path):
                return {
                    'success': True,
                    'file_path': output_path,
                    'title': title,
                    'artist': artist,
                    'cover_path': cover_path
                }
            else:
                # Try to find the downloaded file with different extensions
                for ext in ['.mp3', '.m4a', '.webm', '.opus']:
                    check_path = os.path.join(self.music_path, f"{base_filename}{ext}")
                    if os.path.exists(check_path):
                        return {
                            'success': True,
                            'file_path': check_path,
                            'title': title,
                            'artist': artist,
                            'cover_path': cover_path
                        }
                
                return {
                    'success': False,
                    'error': 'Download completed but file not found'
                }
                    
        except Exception as e:
            return {
                'success': False,
                'error': str(e)
            }
    
    def download_playlist(self, url, progress_callback=None):
        """
        Download all audio from a YouTube playlist.
        
        Args:
            url: YouTube or YouTube Music playlist URL
            progress_callback: Optional callback function(current, total, message)
            
        Returns:
            dict with success status, playlist_name, and list of songs
        """
        try:
            import yt_dlp
        except ImportError:
            return {
                'success': False,
                'error': 'yt-dlp not installed. Please run: pip install yt-dlp'
            }
        
        if not self._is_valid_youtube_playlist_url(url):
            return {
                'success': False,
                'error': 'Invalid YouTube playlist URL'
            }
        
        try:
            if progress_callback:
                progress_callback(0, 0, "Fetching playlist information...")
                
            playlist_info = self._extract_playlist_info(url)
            if not playlist_info:
                return {
                    'success': False,
                    'error': 'Could not fetch playlist information'
                }
            
            playlist_name = playlist_info.get('title', 'Imported Playlist')
            video_entries = playlist_info.get('entries', [])
            
            if not video_entries:
                return {
                    'success': False,
                    'error': 'Playlist is empty'
                }
            
            downloaded_songs = []
            total_videos = len(video_entries)
            
            for index, entry in enumerate(video_entries, 1):
                if not entry:
                    continue
                
                video_url = entry.get('url')
                if not video_url:
                    continue
                
                title = entry.get('title', 'Unknown Title')
                if progress_callback:
                    progress_callback(index, total_videos, f"Downloading: {title}")
                
                song_result = self._download_single_with_info(entry)
                
                if song_result.get('success') and song_result.get('file_path'):
                    downloaded_songs.append({
                        'file_path': song_result['file_path'],
                        'title': song_result.get('title'),
                        'artist': song_result.get('artist'),
                        'cover_path': song_result.get('cover_path'),
                        'already_exists': song_result.get('already_exists', False)
                    })
            
            if not downloaded_songs:
                return {
                    'success': False,
                    'error': 'No songs were downloaded from the playlist'
                }
            
            return {
                'success': True,
                'playlist_name': playlist_name,
                'songs': downloaded_songs,
                'song_count': len(downloaded_songs)
            }
            
        except Exception as e:
            return {
                'success': False,
                'error': str(e)
            }
    
    def _download_single_with_info(self, info):
        """Download a single video using pre-extracted info (for playlist downloads)."""
        try:
            title = info.get('title', 'Unknown Title')
            artist = info.get('artist') or info.get('uploader', 'Unknown Artist')
            thumbnail_url = info.get('thumbnail')
            
            safe_title = self._sanitize_filename(title)
            safe_artist = self._sanitize_filename(artist)
            base_filename = f"{safe_title} - {safe_artist}"
            output_path = os.path.join(self.music_path, f"{base_filename}.mp3")
            
            # Check if file already exists (duplicate detection)
            existing_path = None
            if os.path.exists(output_path):
                existing_path = output_path
            else:
                # Also check for other audio formats
                for ext in ['.m4a', '.webm', '.opus', '.flac']:
                    check_path = os.path.join(self.music_path, f"{base_filename}{ext}")
                    if os.path.exists(check_path):
                        existing_path = check_path
                        break
            
            if existing_path:
                return {
                    'success': True,
                    'already_exists': True,
                    'file_path': existing_path,
                    'title': title,
                    'artist': artist
                }
            
            cover_path = None
            if thumbnail_url:
                cover_path = self._download_thumbnail(thumbnail_url, base_filename)
            
            ydl_opts = self._audio_ydl_opts(base_filename)
            
            video_url = info.get('url')
            if not video_url:
                return {'success': False, 'error': 'No video URL in entry'}
            
            ok, dl_err = self._retry_ydl(ydl_opts, [video_url], label=f"download \"{title}\"")
            if not ok:
                return {'success': False, 'error': f'Download failed after {self.MAX_RETRIES} attempts: {dl_err}'}
            
            if os.path.exists(output_path):
                return {
                    'success': True,
                    'file_path': output_path,
                    'title': title,
                    'artist': artist,
                    'cover_path': cover_path
                }
            
            for ext in ['.mp3', '.m4a', '.webm', '.opus']:
                check_path = os.path.join(self.music_path, f"{base_filename}{ext}")
                if os.path.exists(check_path):
                    return {
                        'success': True,
                        'file_path': check_path,
                        'title': title,
                        'artist': artist,
                        'cover_path': cover_path
                    }
            
            return {'success': False, 'error': 'File not found after download'}
            
        except Exception as e:
            return {'success': False, 'error': str(e)}
    
    def _download_single(self, url):
        """Download a single video (helper for playlist downloads)."""
        try:
            info, err = self._retry_extract_info(url, label="info extraction")
            if info is None:
                return {'success': False, 'error': f'Failed to extract video info: {err}'}
            
            title = info.get('title', 'Unknown Title')
            artist = info.get('artist') or info.get('uploader', 'Unknown Artist')
            thumbnail_url = info.get('thumbnail')
            
            safe_title = self._sanitize_filename(title)
            safe_artist = self._sanitize_filename(artist)
            base_filename = f"{safe_title} - {safe_artist}"
            output_path = os.path.join(self.music_path, f"{base_filename}.mp3")
            
            cover_path = None
            if thumbnail_url:
                cover_path = self._download_thumbnail(thumbnail_url, base_filename)
            
            ydl_opts = self._audio_ydl_opts(base_filename)
            
            ok, dl_err = self._retry_ydl(ydl_opts, [url], label=f"download \"{title}\"")
            if not ok:
                return {'success': False, 'error': f'Download failed after {self.MAX_RETRIES} attempts: {dl_err}'}
            
            if os.path.exists(output_path):
                return {
                    'success': True,
                    'file_path': output_path,
                    'title': title,
                    'artist': artist,
                    'cover_path': cover_path
                }
            
            for ext in ['.mp3', '.m4a', '.webm', '.opus']:
                check_path = os.path.join(self.music_path, f"{base_filename}{ext}")
                if os.path.exists(check_path):
                    return {
                        'success': True,
                        'file_path': check_path,
                        'title': title,
                        'artist': artist,
                        'cover_path': cover_path
                    }
            
            return {'success': False, 'error': 'File not found after download'}
            
        except Exception as e:
            return {'success': False, 'error': str(e)}
    
    def _extract_playlist_info(self, url):
        """Extract playlist title and video entries from a playlist URL."""
        url = youtube_playlist_url(url)
        if not url:
            print("Error extracting playlist info: not a YouTube playlist URL")
            return None
        try:
            ydl_opts = {
                'quiet': True,
                'no_warnings': True,
                'extract_flat': True
            }
            
            info, err = self._retry_extract_info(url, ydl_opts=ydl_opts, label="playlist info extraction")
            if info is None:
                print(f"Error extracting playlist info: {err}")
                return None
            
            playlist_title = info.get('title', 'Imported Playlist')
            entries = info.get('entries', [])
            
            video_entries = []
            for entry in entries:
                if entry and entry.get('url'):
                    video_id = self._extract_video_id(entry['url'])
                    thumbnail_url = None
                    if video_id:
                        thumbnail_url = f"https://img.youtube.com/vi/{video_id}/maxresdefault.jpg"
                    
                    video_entries.append({
                        'url': entry['url'],
                        'title': entry.get('title'),
                        'thumbnail': thumbnail_url,
                        'uploader': entry.get('uploader'),
                        'artist': entry.get('artist'),
                        'video_id': video_id
                    })
            
            return {
                'title': playlist_title,
                'entries': video_entries
            }
            
        except Exception as e:
            print(f"Error extracting playlist info: {e}")
            return None
    
    def _is_valid_youtube_playlist_url(self, url):
        """Check if URL is a valid YouTube or YouTube Music playlist URL."""
        playlist_patterns = [
            r'(https?://)?(www\.)?youtube\.com/playlist\?list=[\w-]+',
            r'(https?://)?music\.youtube\.com/playlist\?list=[\w-]+',
        ]
        
        for pattern in playlist_patterns:
            if re.match(pattern, url):
                return True
        return False
    
    def _download_thumbnail(self, url, filename):
        """Download thumbnail and save to covers folder."""
        try:
            covers_dir = os.path.join(self.music_path, 'covers')
            os.makedirs(covers_dir, exist_ok=True)
            
            thumbnail_urls = []
            
            if 'i.ytimg.com' in url or 'img.youtube.com' in url:
                video_id = self._extract_video_id(url)
                if video_id:
                    thumbnail_urls = [
                        url,
                        f"https://img.youtube.com/vi/{video_id}/sddefault.jpg",
                        f"https://img.youtube.com/vi/{video_id}/hqdefault.jpg",
                        f"https://img.youtube.com/vi/{video_id}/mqdefault.jpg",
                        f"https://img.youtube.com/vi/{video_id}/default.jpg"
                    ]
            else:
                thumbnail_urls = [url]
            
            for thumbnail_url in thumbnail_urls:
                try:
                    with requests.get(thumbnail_url, timeout=10) as response:
                        if response.status_code == 200 and len(response.content) > 1000:
                            file_hash = hashlib.md5(filename.encode()).hexdigest()
                            cover_filename = f"{file_hash}.jpg"
                            cover_path = os.path.join(covers_dir, cover_filename)
                            
                            with open(cover_path, 'wb') as f:
                                f.write(response.content)
                            
                            return os.path.join('covers', cover_filename)
                except Exception:
                    continue
            
        except Exception as e:
            print(f"Error downloading thumbnail: {e}")
        
        return None
    
    def _extract_video_id(self, url):
        """Extract video ID from URL (video or thumbnail)."""
        # Try to extract from thumbnail URL like https://i.ytimg.com/vi/VIDEO_ID/...
        # Also handles vi_webp format: https://i.ytimg.com/vi_webp/VIDEO_ID/...
        match = re.search(r'/vi(?:_webp)?/([a-zA-Z0-9_-]+)/', url)
        if match:
            return match.group(1)
            
        # Try to extract from video URL
        # v=VIDEO_ID
        match = re.search(r'[?&]v=([a-zA-Z0-9_-]+)', url)
        if match:
            return match.group(1)
            
        # youtu.be/VIDEO_ID
        match = re.search(r'youtu\.be/([a-zA-Z0-9_-]+)', url)
        if match:
            return match.group(1)
            
        # shorts/VIDEO_ID
        match = re.search(r'/shorts/([a-zA-Z0-9_-]+)', url)
        if match:
            return match.group(1)
            
        return None
    
    def _is_valid_youtube_url(self, url):
        """Check if URL is a valid YouTube or YouTube Music URL."""
        youtube_patterns = [
            r'(https?://)?(www\.)?youtube\.com/watch\?v=[\w-]+',
            r'(https?://)?(www\.)?youtu\.be/[\w-]+',
            r'(https?://)?music\.youtube\.com/watch\?v=[\w-]+',
            r'(https?://)?(www\.)?youtube\.com/shorts/[\w-]+',
        ]
        
        for pattern in youtube_patterns:
            if re.match(pattern, url):
                return True
        return False
    
    def _sanitize_filename(self, filename):
        """Remove invalid characters from filename."""
        # Remove invalid characters for Windows/Linux/Mac
        invalid_chars = '<>:"/\\|?*'
        for char in invalid_chars:
            filename = filename.replace(char, '')
        
        # Remove leading/trailing spaces and dots
        filename = filename.strip(' .')
        
        # Limit length
        if len(filename) > 200:
            filename = filename[:200]
        
        return filename
