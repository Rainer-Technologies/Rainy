"""Background worker that drains the enrichment_jobs queue.

A single daemon thread processes enrichment jobs one at a time:
  - scope='song'     -> enrich one song (cover if it has none, audio analysis
                        and external metadata)
  - scope='backfill' -> enrich every song in the library that lacks features,
                        starting with the covers that are missing

Only one worker runs per process; start_worker() is idempotent and
reloader-safe (call it from app startup, guarded like the import worker).
"""
import os
import threading
import time

from models.database import Database
from models.enrichment_job import EnrichmentJobModel
from models.song_metadata import SongFeaturesModel, SongMetadataModel, SongTagsModel
from utils import audio_analyzer, lastfm, ml_runner
from utils.mem_utils import release_memory

_worker_thread = None
_worker_lock = threading.Lock()
_wakeup = threading.Event()
POLL_INTERVAL = 5.0
IDLE_UNLOAD_SECONDS = float(os.environ.get('RAINY_GENRE_IDLE_UNLOAD', '300'))
_GC_INTERVAL = 5
# Covers that fail in a row before giving up: it is the connection, not the songs.
_MAX_COVER_FAILURES = 3


def _release_memory():
    release_memory()


def notify():
    """Wake the worker immediately (e.g. right after enqueuing a job)."""
    _wakeup.set()


def _full_path(music_path, rel_path):
    return os.path.normpath(os.path.join(music_path, rel_path))


def _song_label(song):
    """Short '"Title" — Artist' label used in progress messages."""
    title = (song.get('title') or 'Unknown title').strip()
    artist = (song.get('artist') or '').split(',')[0].strip()
    if len(title) > 40:
        title = title[:39].rstrip() + '…'
    label = f'"{title}"'
    if artist and artist != 'Unknown Artist':
        label += f' — {artist}'
    return label


def _fill_covers(songs, music_path, on_song=None):
    """Look up the covers of these songs. Best-effort: never raises."""
    from utils import cover_finder
    found = failures = 0
    for i, song in enumerate(songs):
        if on_song:
            on_song(i, song)
        try:
            found += cover_finder.fill_cover(song, music_path)
            failures = 0
        except Exception as e:  # noqa: BLE001
            failures += 1
            print(f"[enrich-worker] no cover for song {song['id']}: {e}")
            if failures >= _MAX_COVER_FAILURES:
                print('[enrich-worker] covers left for the next time')
                break
    return found


def _enrich_one_song(song, music_path, on_progress, force=False):
    """Run audio analysis + external metadata for one song row.

    With ``force=False`` the (expensive) local audio analysis only runs when
    the song has no features yet; external metadata is always refreshed. With
    ``force=True`` everything is recomputed from scratch.
    """
    song_id = song['id']

    # 1 & 2. Local audio analysis (librosa) + genre classification (Discogs-EffNet).
    existing = SongFeaturesModel.get(song_id)
    need_audio = bool(force or not existing)
    full = _full_path(music_path, song['file_path'])
    if os.path.isfile(full):
        if ml_runner.use_subprocess():
            ml_res = ml_runner.run_enrich_audio(
                full, need_audio=need_audio, need_tags=True, on_progress=on_progress,
            )
            if need_audio:
                features = ml_res.get('audio')
                if features:
                    SongFeaturesModel.upsert(song_id, features)
                elif ml_res.get('audio_err'):
                    print(f"[enrich-worker] audio analysis failed for song {song_id}: {ml_res['audio_err']}")
            results = ml_res.get('tags')
            if results:
                from utils.genre_classifier import top_level_genre
                SongMetadataModel.set_genre_if_placeholder(
                    song_id, top_level_genre(results))
                SongTagsModel.replace_for_song(
                    song_id, results, source='discogs-effnet')
            elif ml_res.get('tags_err'):
                print(f"[enrich-worker] genre classification failed for song {song_id}: {ml_res['tags_err']}")
        else:
            on_progress(5, 'Analysing audio (tempo, key, timbre)…')
            if need_audio:
                features = audio_analyzer.analyze_file(full)
                if features:
                    SongFeaturesModel.upsert(song_id, features)

            on_progress(15, 'Classifying genre…')
            from utils.genre_classifier import classify_file, top_level_genre
            results = classify_file(full)
            if results:
                # Fill songs.genre (replacing junk ID3 placeholders like 'Music')
                # and store the top labels as tag chips.
                SongMetadataModel.set_genre_if_placeholder(
                    song_id, top_level_genre(results))
                SongTagsModel.replace_for_song(
                    song_id, results, source='discogs-effnet')

    # 3. External metadata (Last.fm + MusicBrainz).
    summary = lastfm.enrich_song(
        song_id, song.get('artist'), song.get('title'),
        on_progress=on_progress,
    )

    # 4. Mark the song as enriched so future "analyse unanalysed" jobs skip it.
    SongMetadataModel.mark_enriched(song_id)

    # 5. If the light show score was analysed before tags arrived, refresh its
    #    genre profile now (in place, or re-queue if drop eligibility changed).
    from utils import lightshow_worker
    lightshow_worker.refresh_profile_from_tags(song_id)
    return summary


def _process_song_job(job, music_path):
    job_id = job['id']
    song = Database.execute_query(
        "SELECT * FROM songs WHERE id = %s", (job['song_id'],), fetch_one=True,
    )
    if not song:
        EnrichmentJobModel.fail(job_id, 'Song not found')
        return

    def on_progress(pct, msg):
        try:
            text = f"{_song_label(song)} · {msg}"
            EnrichmentJobModel.update_progress(job_id, int(pct), text[:500])
        except Exception as e:  # noqa: BLE001
            print(f"[enrich-worker] progress update failed: {e}")

    try:
        if not song.get('cover_path') and not song.get('cover_checked_at') and not song.get('transient'):
            _fill_covers([song], music_path, lambda _i, _song: on_progress(2, 'Looking for its cover…'))
        summary = _enrich_one_song(song, music_path, on_progress, force=bool(job.get('force_full')))
        EnrichmentJobModel.complete(job_id, {'enriched': 1, **summary})
    except Exception as e:  # noqa: BLE001
        print(f"[enrich-worker] song job {job_id} crashed: {e}")
        EnrichmentJobModel.fail(job_id, str(e))


def _process_backfill_job(job, music_path):
    """Enrich songs library-wide, streaming overall progress.

    A normal backfill only touches songs that haven't been enriched yet
    (``enriched_at IS NULL``); a forced one re-analyses the entire library.
    """
    job_id = job['id']
    force = bool(job.get('force_full'))
    if force:
        songs = Database.execute_query(
            "SELECT * FROM songs ORDER BY id ASC", fetch_all=True,
        ) or []
    else:
        songs = Database.execute_query(
            "SELECT * FROM songs WHERE enriched_at IS NULL ORDER BY id ASC",
            fetch_all=True,
        ) or []
    # Per-user scoped backfill: the enqueue stashed an explicit song-id list
    # (JSON) in `result` — honour it so a regular user's 'run for my library'
    # only touches their own visible songs.
    import json as _json
    scope_ids = None
    if job.get('result'):
        try:
            scope_ids = set(_json.loads(job['result']))
        except Exception:  # noqa: BLE001
            scope_ids = None
    if scope_ids is not None:
        songs = [s for s in songs if s['id'] in scope_ids]

    # Covers first: they are quick, and the ones that show.
    from utils.cover_finder import songs_without_cover
    bare = songs_without_cover(scope_ids)
    covers = _fill_covers(bare, music_path, lambda i, song: EnrichmentJobModel.update_progress(
        job_id, 0, f"[{i + 1}/{len(bare)}] {_song_label(song)} · Looking for its cover…"))

    total = len(songs)
    done = 0
    enriched = 0
    failed = 0

    if total == 0:
        EnrichmentJobModel.complete(job_id, {
            'total': 0, 'enriched': 0, 'failed': 0, 'forced': force, 'covers': covers,
        })
        return

    EnrichmentJobModel.update_progress(
        job_id, 0,
        f"Analysing {total} song{'s' if total != 1 else ''}"
        f"{' (full re-analysis)' if force else ''}…",
    )

    try:
        for i, song in enumerate(songs):
            def on_progress(_pct, msg):
                # Map per-song progress into the overall 0-100 range.
                overall = int(((i + _pct / 100.0) / max(total, 1)) * 100)
                try:
                    EnrichmentJobModel.update_progress(
                        job_id, min(overall, 99),
                        f"[{i + 1}/{total}] {_song_label(song)} · {msg}",
                    )
                except Exception:  # noqa: BLE001
                    pass

            try:
                _enrich_one_song(song, music_path, on_progress, force=force)
                enriched += 1
            except Exception as e:  # noqa: BLE001
                failed += 1
                print(f"[enrich-worker] backfill song {song['id']} failed: {e}")
            done += 1
            if done % _GC_INTERVAL == 0:
                _release_memory()

        _release_memory()
        EnrichmentJobModel.complete(job_id, {
            'total': total, 'enriched': enriched, 'failed': failed,
            'forced': force, 'covers': covers,
        })
    except Exception as e:  # noqa: BLE001
        print(f"[enrich-worker] backfill job {job_id} crashed: {e}")
        EnrichmentJobModel.fail(job_id, str(e))


def _process_job(job, music_path):
    if job['scope'] == 'backfill':
        _process_backfill_job(job, music_path)
    else:
        _process_song_job(job, music_path)


def _worker_loop():
    from models.settings import SettingsModel

    print("[enrich-worker] started")
    last_work = time.monotonic()
    session_unloaded = True
    while True:
        try:
            music_path = SettingsModel.get_music_path()
            job = EnrichmentJobModel.claim_next() if music_path else None
            if job is None:
                ml_runner.shutdown_if_idle()
                if not session_unloaded and (time.monotonic() - last_work) >= IDLE_UNLOAD_SECONDS:
                    from utils.genre_classifier import unload_session
                    unload_session()
                    session_unloaded = True
                _wakeup.wait(POLL_INTERVAL)
                _wakeup.clear()
                continue

            print(f"[enrich-worker] processing job {job['id']} ({job['scope']})")
            try:
                _process_job(job, music_path)
            finally:
                last_work = time.monotonic()
                if not ml_runner.use_subprocess():
                    session_unloaded = False
                _release_memory()
        except Exception as e:  # noqa: BLE001
            print(f"[enrich-worker] loop error: {e}")
            time.sleep(POLL_INTERVAL)


def start_worker():
    """Start the background worker thread (idempotent)."""
    global _worker_thread
    with _worker_lock:
        if _worker_thread is not None and _worker_thread.is_alive():
            return
        _worker_thread = threading.Thread(
            target=_worker_loop, name='enrichment-worker', daemon=True,
        )
        _worker_thread.start()
