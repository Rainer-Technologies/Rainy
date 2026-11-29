import time
from datetime import datetime, timezone

from .database import Database, IntegrityError, is_fk_violation

# A play reported by an offline client may be old, but never older than this.
MAX_PLAY_AGE_SECONDS = 30 * 24 * 3600
# A single listen can't plausibly exceed this (guards SUM(duration) against junk).
MAX_LISTEN_SECONDS = 24 * 3600
MAX_PLAY_ID_LEN = 64


class InvalidPlay(ValueError):
    """The payload can never succeed — clients must drop it instead of retrying."""


def _to_epoch_iso(epoch):
    if epoch is None:
        return None
    return datetime.fromtimestamp(int(epoch), tz=timezone.utc).isoformat()


def _song_dict(row):
    return {
        'id': row['song_id'],
        'path': row['file_path'],
        'title': row['title'],
        'artist': row['artist'],
        'album': row['album'],
        'duration': row['duration'],
        'track': row['track_number'],
        'year': row['year'],
        'genre': row['genre'],
        'cover_path': row['cover_path'],
    }


def _num(value, default=0):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number or number in (float('inf'), float('-inf')):
        return default
    return number


def _artist_names(raw):
    """Individual names from a comma-joined credit ("A, B" -> ["A", "B"]).

    Mirrors the scanner's normalize_artist: case-insensitive dedupe, first
    spelling kept; an empty credit falls back to Unknown Artist.
    """
    seen = set()
    names = []
    for part in str(raw or '').split(','):
        name = part.strip()
        if not name:
            continue
        key = name.lower()
        if key not in seen:
            seen.add(key)
            names.append(name)
    return names or ['Unknown Artist']


def aggregate_top_artists(song_rows, limit):
    """Per-artist totals from per-song play rows ({artist, play_count}).

    Collaboration credits are split so every artist on a track gets the
    play — "A, B" is a credit, not an artist of its own. Names merge
    case-insensitively; ties break alphabetically.
    """
    plays, songs, display = {}, {}, {}
    for row in song_rows:
        count = int(row['play_count'])
        for name in _artist_names(row['artist']):
            key = name.lower()
            if key not in display:
                display[key] = name
            plays[key] = plays.get(key, 0) + count
            songs[key] = songs.get(key, 0) + 1
    ranked = sorted(plays, key=lambda k: (-plays[k], display[k].lower(), display[k]))
    return [{'artist': display[k], 'play_count': plays[k], 'song_count': songs[k]}
            for k in ranked[:limit]]


def _text(value, limit):
    if value is None:
        return None
    s = str(value).strip()
    return s[:limit] if s else None


class PlaybackHistoryModel:
    @staticmethod
    def normalize_play(data):
        """Validate/clean one client play report; raises InvalidPlay.

        Accepts either a positive library `song_id` or an `external_id`
        (e.g. YouTube Music videoId for preview-only radio/mix tracks), or both.
        """
        if not isinstance(data, dict):
            raise InvalidPlay('song_id or external_id is required')

        external_id = _text(data.get('external_id'), MAX_PLAY_ID_LEN)

        raw_song_id = data.get('song_id')
        song_id = None
        if raw_song_id is not None:
            try:
                parsed = int(raw_song_id)
            except (TypeError, ValueError):
                raise InvalidPlay('song_id must be an integer')
            if parsed > 0:
                song_id = parsed
            elif not external_id:
                raise InvalidPlay('song_id must be positive')

        if song_id is None and not external_id:
            raise InvalidPlay('song_id is required')

        play_id = data.get('play_id')
        if play_id is not None:
            play_id = str(play_id).strip()
            if not play_id or len(play_id) > MAX_PLAY_ID_LEN:
                raise InvalidPlay('invalid play_id')

        client = _text(data.get('client'), 16)

        duration = int(round(min(max(_num(data.get('duration')), 0), MAX_LISTEN_SECONDS)))
        position = int(round(min(max(_num(data.get('position')), 0), MAX_LISTEN_SECONDS)))
        # Legacy clients send no `counted`; every report they made was a
        # qualifying listen.
        counted = 1 if data.get('counted', True) else 0
        # Offline clients report how long ago the play started (relative, so a
        # skewed phone clock can't put plays in the future/past).
        age = min(max(_num(data.get('age_seconds')), 0), MAX_PLAY_AGE_SECONDS)

        return {
            'song_id': song_id,
            'play_id': play_id,
            'client': client,
            'duration': duration,
            'position': position,
            'counted': counted,
            'age': age,
            'external_id': external_id,
            'song_title': _text(data.get('title') or data.get('song_title'), 255),
            'song_artist': _text(data.get('artist') or data.get('song_artist'), 255),
            'song_album': _text(data.get('album') or data.get('song_album'), 255),
            'song_genre': _text(data.get('genre') or data.get('song_genre'), 100),
        }

    @staticmethod
    def record_play(user_id, song_id, position=0, duration=0, play_id=None,
                    counted=True, age_seconds=0, client=None,
                    external_id=None, title=None, artist=None,
                    album=None, genre=None):
        """Record (or update) a listen.

        With a ``play_id`` the write is an upsert keyed on (user, play_id): a
        repeat report of the same listen raises its listened-seconds and
        promotes it to ``counted`` (and links ``song_id`` once a preview
        finishes downloading) but never creates a second row.

        Raises InvalidPlay for unusable input and LookupError when the song
        no longer exists.
        """
        play = PlaybackHistoryModel.normalize_play({
            'song_id': song_id, 'position': position, 'duration': duration,
            'play_id': play_id, 'counted': counted, 'age_seconds': age_seconds,
            'client': client, 'external_id': external_id,
            'title': title, 'artist': artist, 'album': album, 'genre': genre,
        })
        return PlaybackHistoryModel._insert(user_id, play)

    @staticmethod
    def _insert(user_id, play):
        # Fill metadata snapshot from `songs` so Insights/Wrapped keep the
        # title/artist/album/genre even after a transient radio song is deleted.
        if play['song_id'] is not None and not (play['song_title'] and play['song_artist']):
            row = Database.execute_query(
                "SELECT title, artist, album, genre, youtube_id FROM songs WHERE id = %s",
                (play['song_id'],), fetch_one=True,
            )
            if isinstance(row, dict):
                play = dict(play)
                play['song_title'] = play['song_title'] or _text(row.get('title'), 255)
                play['song_artist'] = play['song_artist'] or _text(row.get('artist'), 255)
                play['song_album'] = play['song_album'] or _text(row.get('album'), 255)
                play['song_genre'] = play['song_genre'] or _text(row.get('genre'), 100)
                play['external_id'] = play['external_id'] or _text(row.get('youtube_id'), MAX_PLAY_ID_LEN)

        # played_at is computed here and stored via FROM_UNIXTIME so it doesn't
        # depend on the DB session timezone (reads use UNIX_TIMESTAMP).
        played_epoch = int(time.time() - play['age'])
        query = """
            INSERT INTO play_history
                (user_id, song_id, position, duration, played_at, play_id, counted, client,
                 external_id, song_title, song_artist, song_album, song_genre)
            VALUES (%s, %s, %s, %s, FROM_UNIXTIME(%s), %s, %s, %s, %s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE
                song_id = COALESCE(song_id, VALUES(song_id)),
                duration = GREATEST(duration, VALUES(duration)),
                counted = GREATEST(counted, VALUES(counted)),
                external_id = COALESCE(external_id, VALUES(external_id)),
                song_title = COALESCE(song_title, VALUES(song_title)),
                song_artist = COALESCE(song_artist, VALUES(song_artist)),
                song_album = COALESCE(song_album, VALUES(song_album)),
                song_genre = COALESCE(song_genre, VALUES(song_genre))
        """
        try:
            return Database.execute_query(query, (
                user_id, play['song_id'], play['position'], play['duration'],
                played_epoch, play['play_id'], play['counted'], play['client'],
                play['external_id'], play['song_title'], play['song_artist'],
                play['song_album'], play['song_genre'],
            ))
        except IntegrityError as e:
            # FK violation: the song was deleted (or never existed).
            if is_fk_violation(e):
                raise LookupError('song not found')
            raise

    @staticmethod
    def record_plays(user_id, plays):
        """Record a batch (offline-queue flush). Each item is independent.

        Returns (recorded_play_ids_or_indexes, rejected) where ``rejected`` are
        items that can never succeed (bad payload / deleted song) so the client
        can drop them; anything else raises and the whole batch is retried.
        """
        recorded, rejected = [], []
        for idx, raw in enumerate(plays):
            key = raw.get('play_id') if isinstance(raw, dict) else None
            try:
                play = PlaybackHistoryModel.normalize_play(raw)
                PlaybackHistoryModel._insert(user_id, play)
                recorded.append(key if key is not None else idx)
            except (InvalidPlay, LookupError):
                rejected.append(key if key is not None else idx)
        return recorded, rejected

    @staticmethod
    def get_recently_played(user_id, limit=50, offset=0):
        """Recently played songs (one entry per song, newest listen first).

        Includes songs listened to for only a few seconds, so what you just
        started on one device shows up on the others straight away.
        """
        query = """
            SELECT r.song_id, UNIX_TIMESTAMP(r.last_played) AS played_epoch,
                   s.title, s.artist, s.album, s.duration, s.cover_path, s.genre,
                   s.year, s.track_number, s.file_path
            FROM (
                SELECT song_id, MAX(played_at) AS last_played, MAX(id) AS last_id
                FROM play_history
                WHERE user_id = %s AND song_id IS NOT NULL
                GROUP BY song_id
                ORDER BY last_played DESC, last_id DESC
                LIMIT %s OFFSET %s
            ) r
            JOIN songs s ON s.id = r.song_id
            ORDER BY r.last_played DESC, r.last_id DESC
        """
        results = Database.execute_query(query, (user_id, limit, offset), fetch_all=True) or []
        songs = []
        for row in results:
            song = _song_dict(row)
            # ISO with explicit UTC offset so browsers/phones parse an absolute
            # instant regardless of their own timezone.
            song['played_at'] = _to_epoch_iso(row['played_epoch'])
            songs.append(song)
        return songs

    @staticmethod
    def get_play_counts(user_id, limit=50):
        """Most played songs (qualifying listens only), ties broken by recency."""
        query = """
            SELECT r.song_id, r.play_count, UNIX_TIMESTAMP(r.last_played) AS played_epoch,
                   s.title, s.artist, s.album, s.duration, s.cover_path, s.genre,
                   s.year, s.track_number, s.file_path
            FROM (
                SELECT song_id, COUNT(*) AS play_count,
                       MAX(played_at) AS last_played, MAX(id) AS last_id
                FROM play_history
                WHERE user_id = %s AND counted = 1 AND song_id IS NOT NULL
                GROUP BY song_id
                ORDER BY play_count DESC, last_played DESC, last_id DESC
                LIMIT %s
            ) r
            JOIN songs s ON s.id = r.song_id
            ORDER BY r.play_count DESC, r.last_played DESC, r.last_id DESC
        """
        results = Database.execute_query(query, (user_id, limit), fetch_all=True) or []
        songs = []
        for row in results:
            song = _song_dict(row)
            song['play_count'] = int(row['play_count'])
            song['last_played_at'] = _to_epoch_iso(row['played_epoch'])
            songs.append(song)
        return songs

    @staticmethod
    def get_top_artists(user_id, limit=20):
        """Most listened artists by qualifying play count.

        Plays are aggregated per song first, then collaboration credits are
        split so each credited artist gets the play — grouping by the raw
        credit string would bury featured artists behind one-off "A, B"
        entries. Uses LEFT JOIN so deleted transient radio songs still credit
        their artist via the snapshot column.
        """
        query = """
            SELECT COALESCE(s.artist, ph.song_artist) AS artist, COUNT(*) as play_count
            FROM play_history ph
            LEFT JOIN songs s ON ph.song_id = s.id
            WHERE ph.user_id = %s AND ph.counted = 1
              AND COALESCE(s.artist, ph.song_artist) IS NOT NULL
              AND COALESCE(s.artist, ph.song_artist) != ''
            GROUP BY COALESCE(CAST(s.id AS CHAR), ph.external_id, ph.song_title, CAST(ph.id AS CHAR)),
                     COALESCE(s.artist, ph.song_artist)
        """
        rows = Database.execute_query(query, (user_id,), fetch_all=True) or []
        return aggregate_top_artists(rows, limit)

    @staticmethod
    def get_top_genres(user_id, limit=10):
        """Most listened genres by qualifying play count."""
        query = """
            SELECT COALESCE(NULLIF(s.genre, ''), ph.song_genre) AS genre, COUNT(*) as play_count
            FROM play_history ph
            LEFT JOIN songs s ON ph.song_id = s.id
            WHERE ph.user_id = %s AND ph.counted = 1
              AND COALESCE(NULLIF(s.genre, ''), ph.song_genre) IS NOT NULL
              AND COALESCE(NULLIF(s.genre, ''), ph.song_genre) != ''
            GROUP BY COALESCE(NULLIF(s.genre, ''), ph.song_genre)
            ORDER BY play_count DESC, genre ASC
            LIMIT %s
        """
        rows = Database.execute_query(query, (user_id, limit), fetch_all=True) or []
        for row in rows:
            row['play_count'] = int(row['play_count'])
        return rows

    @staticmethod
    def get_listening_stats(user_id):
        """Aggregate listening statistics (qualifying listens only).

        All values are plain ints — SUM() comes back from MySQL as a Decimal
        that Flask serialises as a *string*, which is what used to make the
        listening-time tile read 0 on some clients.
        """
        query = """
            SELECT COUNT(*) as total_plays,
                   COUNT(DISTINCT COALESCE(CAST(song_id AS CHAR), external_id, song_title)) as unique_songs,
                   COUNT(DISTINCT DATE(played_at)) as active_days,
                   COALESCE(SUM(duration), 0) as total_seconds
            FROM play_history
            WHERE user_id = %s AND counted = 1
        """
        row = Database.execute_query(query, (user_id,), fetch_one=True) or {}
        return {
            'total_plays': int(row.get('total_plays') or 0),
            'unique_songs': int(row.get('unique_songs') or 0),
            'active_days': int(row.get('active_days') or 0),
            'total_seconds': int(row.get('total_seconds') or 0),
        }

    @staticmethod
    def clear_history(user_id):
        """Clear all play history for a user."""
        query = "DELETE FROM play_history WHERE user_id = %s"
        return Database.execute_query(query, (user_id,))
