"""Covers for the songs that came without one.

Looks a song up on YouTube Music (the same search as Edit metadata) and takes
the artwork of the first result that is clearly the same recording. When in
doubt it takes none: a missing cover is better than someone else's.
"""
import hashlib
import re
import unicodedata

from models.database import Database

# A version of a song has its own artwork: these must be in both titles or in neither.
_VERSIONS = re.compile(
    r'\b(live|directo|remix|acoustic|acustico|instrumental|karaoke|cover|tribute|'
    r'sped up|slowed|nightcore|8 bit|lullaby|demo)\b')
_UNKNOWN = {'', 'unknown artist', 'unknown title'}
MAX_SECONDS_APART = 12


def _plain(text):
    """Lowercase letters and digits only, without accents."""
    text = unicodedata.normalize('NFKD', text or '')
    text = ''.join(c for c in text if not unicodedata.combining(c)).lower()
    return ' '.join(re.sub(r'[^\w]+', ' ', text).split())


def _versions(title):
    return set(_VERSIONS.findall(_plain(title)))


def same_recording(song, result):
    """Whether a search result is this song and not another one like it."""
    from routes.music import _artist_segments, _clean_title

    title = _plain(_clean_title(song.get('title')))
    if not title or title != _plain(_clean_title(result.get('title'))):
        return False
    if _versions(song.get('title')) != _versions(result.get('title')):
        return False
    ours = {_plain(a) for a in _artist_segments(song.get('artist'))} - _UNKNOWN
    theirs = {_plain(a) for a in _artist_segments(result.get('artist'))} - _UNKNOWN
    if not ours & theirs:
        return False
    a, b = song.get('duration') or 0, result.get('duration') or 0
    return not (a and b) or abs(float(a) - float(b)) <= MAX_SECONDS_APART


def find_cover_url(song, searcher):
    """The address of the song's artwork, or None. Raises if the search itself fails."""
    title, artist = (song.get('title') or '').strip(), (song.get('artist') or '').strip()
    if _plain(title) in _UNKNOWN or _plain(artist) in _UNKNOWN:
        return None
    matches = [r for r in searcher.search(f'{title} {artist}', limit=8, strict=True)
               if r.get('cover_url') and same_recording(song, r)]
    album = _plain(song.get('album'))
    same_album = [r for r in matches if album and _plain(r.get('album')) == album]
    best = (same_album or matches or [None])[0]
    return best['cover_url'] if best else None


def songs_without_cover(song_ids=None):
    """Songs with no cover that nobody has looked one up for yet."""
    rows = Database.execute_query(
        """
        SELECT * FROM songs
        WHERE transient = 0 AND (cover_path IS NULL OR cover_path = '')
          AND cover_checked_at IS NULL
        ORDER BY id ASC
        """, fetch_all=True) or []
    if song_ids is not None:
        allowed = set(song_ids)
        rows = [r for r in rows if r['id'] in allowed]
    return rows


def fill_cover(song, music_path, searcher=None):
    """Find and save the cover of one song. Returns whether it got one.

    The lookup is remembered either way, so it happens once per song. Raises
    when it could not be made (no connection, nowhere to write): that song is
    left for the next time.
    """
    from utils.metadata import MetadataSearcher
    searcher = searcher or MetadataSearcher()
    url = find_cover_url(song, searcher)
    cover_path = None
    if url:
        name = hashlib.md5(song['file_path'].encode()).hexdigest()
        cover_path = searcher.download_cover(url, music_path, name)
        if not cover_path:
            raise OSError('the cover could not be saved')
        cover_path = cover_path.replace('\\', '/')
        # Somebody may have chosen one in the meantime: theirs stays.
        Database.execute_query(
            "UPDATE songs SET cover_path = %s WHERE id = %s AND (cover_path IS NULL OR cover_path = '')",
            (cover_path, song['id']))
    Database.execute_query("UPDATE songs SET cover_checked_at = NOW() WHERE id = %s", (song['id'],))
    return bool(cover_path)
