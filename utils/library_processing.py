"""How far the library is from being ready: covers, lyrics, light shows and analysis.

One small answer for a screen that waits (the end of the first-run setup),
instead of polling every queue.
"""
import re

from models.database import Database
from models.lightshow_job import ANALYZER_VERSION
from models.lyrics_job import _HAS_SYNCED, ALIGN_VERSION

# The song in a worker's message: [3/14] "Title" — Artist · line 2/40
_TITLE = re.compile(r'"(.+?)"(?: — | · |$)')


def _running(table):
    """(whether the queue has anything left, the title it is on)."""
    jobs = Database.execute_query(
        f"SELECT status, message FROM {table} WHERE status IN ('queued', 'running')",
        fetch_all=True) or []
    for job in jobs:
        match = job['status'] == 'running' and _TITLE.search(job.get('message') or '')
        if match:
            return True, match.group(1)
    return bool(jobs), None


def library_progress():
    """{'songs', 'active', 'current', 'tasks': {name: {'done', 'total', 'active'}}}

    A task that is not active and not complete is over all the same: what is
    left could not be done (an unreadable file, no connection).
    """
    row = Database.execute_query(
        f"""
        SELECT COUNT(*) AS songs,
               SUM(CASE WHEN (s.cover_path IS NOT NULL AND s.cover_path <> '')
                          OR s.cover_checked_at IS NOT NULL THEN 1 ELSE 0 END) AS covers,
               SUM(CASE WHEN l.song_id IS NULL OR ({_HAS_SYNCED} AND (w.song_id IS NULL OR w.version < %s))
                        THEN 0 ELSE 1 END) AS lyrics,
               SUM(CASE WHEN h.version >= %s THEN 1 ELSE 0 END) AS lightshows,
               SUM(CASE WHEN s.enriched_at IS NOT NULL THEN 1 ELSE 0 END) AS analysis
        FROM songs s
        LEFT JOIN song_lyrics l ON l.song_id = s.id
        LEFT JOIN song_lyrics_words w ON w.song_id = s.id
        LEFT JOIN song_lightshows h ON h.song_id = s.id
        WHERE s.transient = 0
        """, (ALIGN_VERSION, ANALYZER_VERSION), fetch_one=True)
    songs = int(row['songs'] or 0)
    done = {name: int(row[name] or 0) for name in ('covers', 'lyrics', 'lightshows', 'analysis')}

    enriching, enriched_title = _running('enrichment_jobs')
    aligning, lyrics_title = _running('lyrics_jobs')
    staging, show_title = _running('lightshow_jobs')
    queues = {'covers': enriching, 'lyrics': aligning, 'lightshows': staging, 'analysis': enriching}
    tasks = {name: {'done': done[name], 'total': songs, 'active': queues[name] and done[name] < songs}
             for name in done}
    return {
        'songs': songs,
        'active': enriching or aligning or staging,
        'current': show_title or lyrics_title or enriched_title,
        'tasks': tasks,
    }
