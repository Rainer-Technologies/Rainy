"""Background daemon worker that renders queued Remotion Wrapped videos.

Mirrors utils/job_worker.py: one daemon thread polls `wrapped_video_jobs`,
ensures Node.js & Remotion dependencies are installed (auto-bootstrapping on
fresh manual deploys), compiles the story + staged audio/cover assets, invokes
`node wrapped-video/render.mjs`, streams live render progress into the database,
and stores the finished MP4 under Config.WRAPPED_VIDEOS_DIR/<user_id>/.
"""
from collections import deque
import hashlib
import json
import os
import shutil
import signal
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
_bootstrap_lock = threading.Lock()
_wakeup = threading.Event()
POLL_INTERVAL = 2.5
RENDER_TIMEOUT = 600


def _kill_proc_group(proc):
    """Best-effort kill of a subprocess and its entire process group."""
    if proc.poll() is not None:
        return
    if os.name == 'posix':
        try:
            os.killpg(proc.pid, signal.SIGKILL)
            return
        except (ProcessLookupError, PermissionError, OSError):
            pass
    try:
        proc.kill()
    except OSError:
        pass


def notify():
    """Wake the worker immediately after enqueuing a render job."""
    _wakeup.set()


def _lockfile_hash():
    for fname in ('package-lock.json', 'package.json'):
        fpath = os.path.join(_REMOTION_DIR, fname)
        if os.path.isfile(fpath):
            h = hashlib.sha256()
            with open(fpath, 'rb') as fh:
                h.update(fh.read())
            return h.hexdigest()
    return ''


def ensure_remotion_ready(on_progress=None):
    """Ensure Node.js is available and `wrapped-video/node_modules` is installed.

    Self-heals manual production deploys (e.g. after `git pull`) where
    `wrapped-video/node_modules` hasn't been installed or updated yet.
    """
    node_bin = shutil.which('node')
    if not node_bin:
        raise RuntimeError(
            'Node.js 18+ was not found in PATH. Install Node.js on the server '
            '(e.g. Node 22 LTS) to render Wrapped videos.'
        )

    renderer_dir = os.path.join(_REMOTION_DIR, 'node_modules', '@remotion', 'renderer')
    stamp_path = os.path.join(_REMOTION_DIR, 'node_modules', '.rainy-deps-hash')
    wanted_hash = _lockfile_hash()

    def _is_up_to_date():
        if not os.path.isdir(renderer_dir):
            return False
        if not wanted_hash:
            return True
        if os.path.isfile(stamp_path):
            try:
                with open(stamp_path, 'r', encoding='utf-8') as fh:
                    return fh.read().strip() == wanted_hash
            except OSError:
                return False
        # Already has @remotion/renderer (e.g. installed manually or in Docker) — stamp it
        try:
            with open(stamp_path, 'w', encoding='utf-8') as fh:
                fh.write(wanted_hash)
        except OSError:
            pass
        return True

    if _is_up_to_date():
        return node_bin

    with _bootstrap_lock:
        if _is_up_to_date():
            return node_bin

        npm_bin = shutil.which('npm')
        if not npm_bin:
            raise RuntimeError(
                'npm was not found in PATH and wrapped-video/node_modules is missing. '
                'Install Node.js + npm or run `npm ci` inside wrapped-video/.'
            )

        if on_progress:
            on_progress(12, 'Installing Remotion video dependencies (first run)')
        print('[wrapped-worker] Installing wrapped-video npm dependencies...', flush=True)

        has_lock = os.path.isfile(os.path.join(_REMOTION_DIR, 'package-lock.json'))
        cmd = [npm_bin, 'ci' if has_lock else 'install', '--no-audit', '--no-fund']
        res = subprocess.run(
            cmd,
            cwd=_REMOTION_DIR,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=300,
        )
        if res.returncode != 0:
            err_tail = _summarize_stderr(res.stderr or res.stdout)
            raise RuntimeError(
                f'Failed to install wrapped-video dependencies via npm: {err_tail}'
            )

        if wanted_hash:
            try:
                with open(stamp_path, 'w', encoding='utf-8') as fh:
                    fh.write(wanted_hash)
            except OSError:
                pass

    return node_bin


def _summarize_stderr(text):
    """Extract the most informative error tail from Node/Remotion stderr."""
    lines = [
        ln.strip()
        for ln in (text or '').splitlines()
        if ln.strip() and not ln.strip().startswith('Downloading Chrome Headless Shell')
    ]
    if not lines:
        return 'Unknown renderer error'
    # Surface key root-cause lines (missing shared libraries, module errors, etc.)
    for ln in lines:
        low = ln.lower()
        if (
            'cannot open shared object file' in low
            or 'err_module_not_found' in low
            or 'error:' in low
            or 'failed to launch' in low
        ):
            return ln[:450]
    return ' | '.join(lines[-3:])[:450]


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

    node_bin = ensure_remotion_ready(on_progress=on_progress)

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
                node_bin, _RENDER_SCRIPT,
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
            start_new_session=(os.name == 'posix'),
        )

        stderr_lines = deque(maxlen=200)

        def _drain_stderr():
            if proc.stderr is None:
                return
            try:
                for err_line in proc.stderr:
                    stderr_lines.append(err_line)
            except Exception:
                pass

        stderr_thread = threading.Thread(
            target=_drain_stderr, name=f'wrapped-stderr-{job_id}', daemon=True
        )
        stderr_thread.start()

        timed_out = threading.Event()

        def _on_timeout():
            timed_out.set()
            _kill_proc_group(proc)

        watchdog = threading.Timer(RENDER_TIMEOUT, _on_timeout)
        watchdog.daemon = True
        watchdog.start()

        duration_sec = None
        stage_labels = {
            'bundling': 'Bundling video scenes',
            'browser': 'Preparing headless browser',
            'preparing': 'Loading composition & soundtrack',
            'rendering': 'Rendering video frames',
        }

        try:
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

            try:
                rc = proc.wait(timeout=RENDER_TIMEOUT)
            except subprocess.TimeoutExpired:
                timed_out.set()
                _kill_proc_group(proc)
                raise RuntimeError(f'Remotion render timed out after {RENDER_TIMEOUT}s')

            stderr_thread.join(timeout=5)
            if timed_out.is_set():
                raise RuntimeError(f'Remotion render timed out after {RENDER_TIMEOUT}s')

            stderr_text = ''.join(stderr_lines)
            if rc != 0 or not os.path.isfile(out_path):
                err_msg = _summarize_stderr(stderr_text) if stderr_text.strip() else f'Remotion exited with code {rc}'
                raise RuntimeError(err_msg)
        finally:
            watchdog.cancel()
            if proc.poll() is None:
                _kill_proc_group(proc)
            try:
                proc.wait(timeout=10)
            except Exception:
                pass
            stderr_thread.join(timeout=5)
            for stream in (proc.stdout, proc.stderr):
                if stream is not None:
                    try:
                        stream.close()
                    except Exception:
                        pass

        meta = {
            'periodLabel': story['periodLabel'],
            'themeId': story['themeId'],
            'outroStyle': story.get('outroStyle'),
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
