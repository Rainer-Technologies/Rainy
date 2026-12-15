import json
from .database import Database

MAX_QUEUE_ITEMS = 500


def _cap_queue(queue, queue_index):
    """Bound stored queue length while keeping `queue_index` aligned."""
    if not isinstance(queue, list):
        return [], 0
    try:
        idx = max(0, int(queue_index or 0))
    except (TypeError, ValueError):
        idx = 0
    if len(queue) <= MAX_QUEUE_ITEMS:
        return queue, (min(idx, len(queue) - 1) if queue else 0)
    half = MAX_QUEUE_ITEMS // 2
    start = max(0, min(idx - half, len(queue) - MAX_QUEUE_ITEMS))
    return queue[start:start + MAX_QUEUE_ITEMS], max(0, min(idx - start, MAX_QUEUE_ITEMS - 1))


class PlaybackStateModel:
    """Server-side playback state for cross-device sync."""

    MAX_QUEUE_ITEMS = MAX_QUEUE_ITEMS

    @staticmethod
    def save_state(user_id, song_id, position, queue, queue_index, is_playing=False):
        """Save or update the user's playback state."""
        capped_queue, capped_index = _cap_queue(queue, queue_index)
        queue_json = json.dumps(capped_queue) if capped_queue else '[]'
        query = """
            INSERT INTO playback_state (user_id, song_id, position, queue, queue_index, is_playing)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE
                song_id = %s, position = %s, queue = %s,
                queue_index = %s, is_playing = %s,
                updated_at = CURRENT_TIMESTAMP
        """
        return Database.execute_query(query, (
            user_id, song_id, position, queue_json, capped_index, is_playing,
            song_id, position, queue_json, capped_index, is_playing
        ))

    @staticmethod
    def get_state(user_id):
        """Get the user's saved playback state."""
        query = """
            SELECT ps.song_id, ps.position, ps.queue, ps.queue_index,
                   ps.is_playing, ps.updated_at,
                   s.title, s.artist, s.album, s.duration, s.cover_path, s.file_path
            FROM playback_state ps
            LEFT JOIN songs s ON ps.song_id = s.id
            WHERE ps.user_id = %s
        """
        row = Database.execute_query(query, (user_id,), fetch_one=True)
        if not row:
            return None

        queue = []
        try:
            queue = json.loads(row['queue']) if row['queue'] else []
        except (json.JSONDecodeError, TypeError):
            queue = []

        return {
            'song_id': row['song_id'],
            'position': float(row['position']) if row['position'] else 0,
            'queue': queue,
            'queue_index': row['queue_index'] or 0,
            'is_playing': bool(row['is_playing']),
            'updated_at': row['updated_at'].isoformat() if row['updated_at'] else None,
            'song': {
                'id': row['song_id'],
                'path': row['file_path'],
                'title': row['title'],
                'artist': row['artist'],
                'album': row['album'],
                'duration': row['duration'],
                'cover_path': row['cover_path']
            } if row['song_id'] else None
        }

    @staticmethod
    def clear_state(user_id):
        """Clear the user's playback state."""
        query = "DELETE FROM playback_state WHERE user_id = %s"
        return Database.execute_query(query, (user_id,))
