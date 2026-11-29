"""Background daemon worker that renders queued Remotion Wrapped videos.

Mirrors utils/job_worker.py: one daemon thread polls `wrapped_video_jobs`,
compiles the story + staged audio/cover assets, invokes `node wrapped-video/render.mjs`,
streams live render progress into the database, and stores the finished MP4 under
Config.WRAPPED_VIDEOS_DIR/<user_id>/.
"""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time

from config import Config
from models.wrapped_job import WrappedJobModel
from utils.wrapped_compiler import compile_wrapped_story

_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
_REMOTION_DIR = os.path.join(_ROOT, 'wrapped-video')
_RENDER_SCRIPT = os.path.join(_REMOTION_DIR, 'render.mjs')

_worker_thread = None
_worker_lock = threading.Lock()
_wakeup = threading.Event()
POLL_INTERVAL = 2.5


def notify():
    """Wake the worker immediately after enqueuing a render job."""
    _wakeup.set()


def render_wrapped_job(job, on_progress=None):
    """Compile story props & invoke Remotion to produce an MP4.

    Returns (output_path, duration_sec, summary_metadata).
    """
    job_id = job['id']
    user_id = job['user_id']
    out_dir = os.path.join(Config.WRAPPED_VIDEOS_DIR, str(user_id))
    os.makedirs(out_dir, exist_ok=True)
    period_tag = f"{job['year']}-{job['month']:02d}" if job.get('month') else str(job['year'])
    out_path = os.path.join(out_dir, f"wrapped_{period_tag}_{job['aspect']}_{job_id}.mp4")

    if not os.path.isfile(_RENDER_SCRIPT):
        raise RuntimeError('Remotion renderer script (wrapped-video/render.mjs) not found')

    staging_dir = tempfile.mkdtemp(prefix=f'rainy_wrapped_{job_id}_')
    try:
        story = compile_wrapped_story(
            user_id=user_id,
            period_type=job['period_type'],
            year=job['year'],
            month=job.get('month'),
            aspect=job.get('aspect') or 'vertical',
            style=job.get('style') or 'auto',
            seed=job.get('seed'),
            language=job.get('language') or 'en',
            staging_dir=staging_dir,
            on_progress=on_progress,
        )

        props_path = os.path.join(staging_dir, 'props.json')
        with open(props_path, 'w', encoding='utf-8') as fh:
            json.dump(story, fh, ensure_ascii=False)

        if on_progress:
            on_progress(16, 'Starting Remotion renderer')

        proc = subprocess.Popen(
            [
                'node', _RENDER_SCRIPT,
                '--props', props_path,
                '--assets', staging_dir,
                '--out', out_path,
            ],
            cwd=_REMOTION_DIR,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding='utf-8',
            errors='replace',
        )

        duration_sec = None
        stage_labels = {
            'bundling': 'Bundling video scenes',
            'preparing': 'Loading composition & soundtrack',
            'rendering': 'Rendering video frames',
        }

        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if not line or not line.startswith('{'):
                continue
            try:
                evt = json.loads(line)
            except Exception:
                continue
            etype = evt.get('type')
            if etype == 'progress' and on_progress:
                pct = int(evt.get('percent', 0))
                stage = stage_labels.get(evt.get('stage'), 'Rendering video')
                on_progress(pct, stage)
            elif etype == 'done':
                duration_sec = evt.get('durationSec')

        stderr_text = proc.stderr.read() if proc.stderr else ''
        rc = proc.wait(timeout=300)
        if rc != 0 or not os.path.isfile(out_path):
            err_msg = (stderr_text.strip().splitlines()[-1] if stderr_text.strip() else f'Remotion exited with code {rc}')
            raise RuntimeError(err_msg)

        meta = {
            'periodLabel': story['periodLabel'],
            'themeId': story['themeId'],
            'aspect': story['aspect'],
            'sceneCount': len(story['scenes']),
            'trackCount': len(story['audioCues']),
            'tracks': [{'title': c['title'], 'artist': c['artist']} for c in story['audioCues']],
            'topSong': story['topSongs'][0]['title'] if story['topSongs'] else None,
            'topArtist': story['topArtists'][0]['name'] if story['topArtists'] else None,
            'archetype': story['archetype']['key'],
        }
        return out_path, duration_sec, meta
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)


def _process_job(job):
    job_id = job['id']

    def on_progress(percent, message):
        try:
            WrappedJobModel.update_progress(job_id, percent, message)
        except Exception as e:
            print(f"[wrapped-worker] progress update failed for job {job_id}: {e}")

    try:
        out_path, duration_sec, meta = render_wrapped_job(job, on_progress=on_progress)
        WrappedJobModel.complete(job_id, out_path, duration_sec=duration_sec, metadata=meta)
    except Exception as e:
        print(f"[wrapped-worker] job {job_id} failed: {e}")
        WrappedJobModel.fail(job_id, str(e))


def _worker_loop():
    print('[wrapped-worker] started')
    try:
        WrappedJobModel.ensure_table()
        WrappedJobModel.recover_interrupted()
    except Exception as e:
        print(f'[wrapped-worker] startup check error: {e}')

    while True:
        try:
            job = WrappedJobModel.claim_next()
            if job is None:
                _wakeup.wait(POLL_INTERVAL)
                _wakeup.clear()
                continue
            print(f"[wrapped-worker] rendering job {job['id']} ({job['period_type']} {job['year']}-{job.get('month') or 'all'})")
            _process_job(job)
        except Exception as e:
            print(f'[wrapped-worker] loop error: {e}')
            time.sleep(POLL_INTERVAL)


def start_worker():
    global _worker_thread
    with _worker_lock:
        if _worker_thread is not None and _worker_thread.is_alive():
            return
        _worker_thread = threading.Thread(
            target=_worker_loop, name='wrapped-video-worker', daemon=True
        )
        _worker_thread.start()
