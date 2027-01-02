"""
Metadata search utility using ytmusicapi
Provides song metadata search from YouTube Music
"""

from ytmusicapi import YTMusic
import requests
import io
import os
import hashlib
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

# Where YouTube Music serves artwork from. Cover URLs come from the client, so
# the server downloads from nowhere else: an arbitrary address would let any
# account read the host's internal network through it.
COVER_HOSTS = ('googleusercontent.com', 'ggpht.com', 'ytimg.com', 'img.youtube.com')
MAX_COVER_BYTES = 10 * 1024 * 1024


def safe_cover_url(url):
    """The address to download a cover from, or None if it isn't YouTube Music artwork."""
    if not isinstance(url, str):
        return None
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return None
    host = parts.netloc.lower()
    # A bare host name only: with a port, credentials or a backslash, urllib
    # and requests can disagree on which host the URL names.
    if parts.scheme != 'https' or not re.fullmatch(r'[a-z0-9.-]+', host):
        return None
    if not any(host == h or host.endswith(f'.{h}') for h in COVER_HOSTS):
        return None
    return parts.geturl()


def _fetch_cover(url):
    """The bytes of the image at url (see safe_cover_url). Raises if it isn't one."""
    from PIL import Image

    # No redirects: they could lead away from the allowed hosts.
    with requests.get(url, timeout=10, stream=True, allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError(f'HTTP {response.status_code}')
        data = bytearray()
        for chunk in response.iter_content(64 * 1024):
            data += chunk
            if len(data) > MAX_COVER_BYTES:
                raise ValueError('the image is too large')
    with Image.open(io.BytesIO(data), formats=('JPEG', 'PNG', 'WEBP', 'GIF')) as img:
        img.verify()
    return bytes(data)



def resize_google_cover(url, size=544):
    """
    Resize Google-hosted cover art URLs (googleusercontent.com/ggpht.com).
    Leaves standard YouTube/ytimg.com URLs intact.
    """
    if not url:
        return url
    if 'googleusercontent.com' not in url and 'ggpht.com' not in url:
        return url
        
    import re
    if '=' in url:
        # Split at first '=' and append size modifier
        base = url.split('=', 1)[0]
        return f"{base}=w{size}-h{size}-rj"
        
    # Match modifiers like -w120-h120 or -s120 at the end of the URL
    pattern = r'-[ws]\d+(?:-h\d+)?(?:-[a-zA-Z0-9-]+)*$'
    if re.search(pattern, url):
        base = re.sub(pattern, '', url)
        return f"{base}=w{size}-h{size}-rj"
        
    return f"{url}=w{size}-h{size}-rj"


_ytm_local = threading.local()


def _get_ytm():
    """Return a thread-local YTMusic client so concurrent threads never share a Session."""
    client = getattr(_ytm_local, 'client', None)
    if client is None:
        client = YTMusic()
        _ytm_local.client = client
    return client


class MetadataSearcher:
    def __init__(self):
        """Initialize the YouTube Music API client."""
        self.ytmusic = _get_ytm()
    
    def search(self, query, limit=10, strict=False):
        """
        Search for songs on YouTube Music.
        
        Args:
            query: Search term (song title, artist, etc.)
            limit: Maximum number of results to return
            strict: Raise when the search fails, instead of returning []
            
        Returns:
            List of song metadata dictionaries
        """
        try:
            results = self.ytmusic.search(query, filter="songs", limit=limit)
            
            songs = []
            for result in results:
                if result.get('resultType') != 'song':
                    continue
                    
                # Extract artist names (deduplicate — YTMusic can return the same
                # artist multiple times for e.g. "Magic" by John Michael Howell)
                artists = result.get('artists', [])
                raw_names = [a.get('name', '').strip() for a in artists if a.get('name') and a.get('name').strip()]
                seen_meta = set()
                deduped_names = []
                for n in raw_names:
                    key = n.lower()
                    if key not in seen_meta:
                        seen_meta.add(key)
                        deduped_names.append(n)
                artist_names = ', '.join(deduped_names)
                
                # Extract album info
                album = result.get('album', {})
                album_name = album.get('name', '') if album else ''
                
                # Extract thumbnail (prefer highest quality)
                thumbnails = result.get('thumbnails', [])
                cover_url = None
                if thumbnails:
                    base_url = thumbnails[-1].get('url')
                    if base_url:
                        cover_url = resize_google_cover(base_url, size=544)
                
                # Extract duration
                duration_text = result.get('duration', '0:00')
                duration_seconds = self._parse_duration(duration_text)
                
                # Extract year from album if available
                year = result.get('year', '')
                
                songs.append({
                    'videoId': result.get('videoId', ''),
                    'title': result.get('title', ''),
                    'artist': artist_names or 'Unknown Artist',
                    'album': album_name or 'Unknown Album',
                    'year': year,
                    'duration': duration_seconds,
                    'duration_text': duration_text,
                    'cover_url': cover_url
                })
            
            return songs
            
        except Exception as e:
            if strict:
                raise
            print(f"Error searching YouTube Music: {e}")
            return []

    def get_artist_info(self, artist_name):
        """
        Look up an artist on YouTube Music and return a description + image.

        Picks the best single match (exact case-insensitive name, otherwise first hit).
        Returns None when nothing usable is found.
        """
        try:
            candidates = self.search_artist_candidates(artist_name, limit=5)
            if not candidates:
                return None
            name = (artist_name or '').strip().lower()
            best = next(
                (c for c in candidates if (c.get('name') or '').lower() == name),
                candidates[0],
            )
            return {
                'description': best.get('description') or '',
                'image_url': best.get('image_url') or '',
                'source_title': best.get('name') or '',
                'source_url': best.get('source_url') or '',
            }
        except Exception as e:
            print(f"Error fetching artist info from YouTube Music: {e}")
            return None

    def search_artist_candidates(self, artist_name, limit=5):
        """
        Search YouTube Music for an artist and return the top candidates, each with
        its full description and thumbnail pre-fetched in parallel.

        Returns a list of dicts:
            [{name, channel_id, image_url, description, source_url}, ...]
        Returns [] when there are no results.
        """
        try:
            ytm = _get_ytm()
            name = (artist_name or '').strip()
            if not name:
                return []

            results = ytm.search(name, filter="artists", limit=limit) or []
            if not results:
                return []

            def fetch_candidate(r):
                channel_id = (r.get('browseId') or '').strip()
                if not channel_id:
                    return None
                thumbs = r.get('thumbnails') or []
                candidate = {
                    'name': (r.get('artist') or '').strip(),
                    'channel_id': channel_id,
                    'image_url': (thumbs[-1].get('url') if thumbs else '') or '',
                    'description': '',
                    'source_url': f"https://music.youtube.com/channel/{channel_id}",
                }
                try:
                    page = _get_ytm().get_artist(channel_id) or {}
                    desc = (page.get('description') or '').strip()
                    if desc:
                        paras = [p.strip() for p in desc.split('\n') if p.strip()]
                        candidate['description'] = '\n\n'.join(paras[:3])
                    if not candidate['image_url'] and page.get('thumbnails'):
                        candidate['image_url'] = page['thumbnails'][-1].get('url') or ''
                    if not candidate['name'] and page.get('name'):
                        candidate['name'] = page['name'].strip()
                except Exception as e:
                    print(f"Could not enrich artist candidate {channel_id}: {e}")
                return candidate

            candidates = []
            with ThreadPoolExecutor(max_workers=max(1, min(limit, 5))) as ex:
                for c in ex.map(fetch_candidate, results):
                    if c:
                        candidates.append(c)
            return candidates
        except Exception as e:
            print(f"Error searching artist candidates: {e}")
            return []

    def _parse_duration(self, duration_text):
        """Convert duration text (e.g., '3:45') to seconds."""
        try:
            parts = duration_text.split(':')
            if len(parts) == 2:
                return int(parts[0]) * 60 + int(parts[1])
            elif len(parts) == 3:
                return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
            return 0
        except (ValueError, AttributeError):
            return 0
    
    def download_cover(self, url, save_dir, filename=None):
        """
        Download cover art from URL and save to specified directory.
        
        Args:
            url: URL of the cover image
            save_dir: Directory to save the image
            filename: Optional filename (without extension). If not provided, will use hash of URL.
            
        Returns:
            Path to saved file, or None if download failed or the URL isn't
            YouTube Music artwork
        """
        url = safe_cover_url(url)
        if not url:
            return None
            
        try:
            # Ensure we're downloading high-resolution images
            # Modify YouTube Music thumbnail URLs to request larger size
            image = _fetch_cover(resize_google_cover(url, size=1200))
            
            # Create covers directory if it doesn't exist
            covers_dir = os.path.join(save_dir, 'covers')
            os.makedirs(covers_dir, exist_ok=True)
            
            # Generate filename from URL hash if not provided
            if not filename:
                filename = hashlib.md5(url.encode()).hexdigest()
            
            # Determine file extension (default to jpg)
            ext = '.jpg'
            if '.png' in url.lower():
                ext = '.png'
            elif '.webp' in url.lower():
                ext = '.webp'
            
            filepath = os.path.join(covers_dir, f"{filename}{ext}")
            
            with open(filepath, 'wb') as f:
                f.write(image)
            
            # Return relative path from save_dir
            return os.path.join('covers', f"{filename}{ext}")
            
        except Exception as e:
            print(f"Error downloading cover: {e}")
            return None
