"""Isolated spawn-based ML subprocess runner.

Heavy native ML runtimes (PyTorch, CTranslate2/Whisper, ONNX Runtime, Numba,
librosa/scipy) allocate large native heaps, thread pools, and JIT caches that
never fully shrink inside a long-lived web server process. Running all ML
compute tasks serially inside a single disposable ``spawn`` child process:

  1. Keeps the web/Gunicorn process lean (zero Flask/DB imports in the child).
  2. Serializes ML tasks with a lock so enrichment, lyrics alignment, and
     lightshow analysis never pile onto CPU/RAM simultaneously.
  3. Automatically exits after idle timeout or ``MAX_JOBS_PER_PROCESS`` jobs so
     100% of native memory is returned to the OS.
"""
import atexit
import multiprocessing
import os
import threading
import time

IDLE_SHUTDOWN_SECONDS = int(os.environ.get('RAINY_ML_IDLE_SECONDS', '180'))
MAX_JOBS_PER_PROCESS = int(os.environ.get('RAINY_ML_MAX_JOBS', '150'))
JOB_TIMEOUT_SECONDS = int(os.environ.get('RAINY_ML_JOB_TIMEOUT', '900'))

_CHILD_ENV_DEFAULTS = {
    'MALLOC_ARENA_MAX': '2',
    'OMP_NUM_THREADS': '2',
    'OPENBLAS_NUM_THREADS': '2',
    'MKL_NUM_THREADS': '2',
    'NUMEXPR_NUM_THREADS': '2',
}


def use_subprocess():
    """Return True when ML tasks should run in the isolated subprocess.

    Disabled explicitly via ``RAINY_ML_SUBPROCESS=0`` and automatically under
    pytest (unless ``RAINY_ML_SUBPROCESS=1`` is set) so unit tests with
    in-process monkeypatches continue to work unchanged.
    """
    flag = os.environ.get('RAINY_ML_SUBPROCESS', '').strip()
    if flag == '0':
        return False
    if os.environ.get('PYTEST_CURRENT_TEST') and flag != '1':
        return False
    return True


def _apply_env_defaults():
    for key, val in _CHILD_ENV_DEFAULTS.items():
        os.environ.setdefault(key, val)


def _send_progress(conn, *args):
    try:
        conn.send(('progress', *args))
    except Exception:  # noqa: BLE001
        pass


def _execute_task(task, payload, conn):
    if task == 'enrich_audio':
        file_path, need_audio, need_tags = payload
        audio_res = None
        tags_res = None
        audio_err = None
        tags_err = None

        if need_audio:
            _send_progress(conn, 5, 'Analysing audio (tempo, key, timbre)…')
            try:
                from utils import audio_analyzer
                audio_res = audio_analyzer.analyze_file(file_path)
            except Exception as exc:  # noqa: BLE001
                audio_err = str(exc)

        if need_tags:
            _send_progress(conn, 15, 'Classifying genre…')
            try:
                from utils import genre_classifier
                tags_res = genre_classifier.classify_file(file_path)
            except Exception as exc:  # noqa: BLE001
                tags_err = str(exc)

        return {
            'audio': audio_res,
            'tags': tags_res,
            'audio_err': audio_err,
            'tags_err': tags_err,
        }

    if task == 'align_lyrics':
        audio_path, synced_lrc = payload
        from utils import lyrics_align

        def _progress(done, total):
            _send_progress(conn, done, total)

        return lyrics_align.align_synced_lyrics(audio_path, synced_lrc, progress=_progress)

    if task == 'analyse_lightshow':
        file_path, tags = payload
        from utils import lightshow_analyzer
        return lightshow_analyzer.analyze_file(file_path, tags=tags)

    raise ValueError(f'Unknown ML task: {task!r}')


def _worker_main(conn, idle_seconds, max_jobs):
    """Entry point for the spawned ML child process (no Flask/DB imports)."""
    _apply_env_defaults()
    jobs_done = 0
    try:
        while True:
            try:
                has_msg = conn.poll(idle_seconds)
            except (EOFError, OSError):
                break
            if not has_msg:
                break
            try:
                msg = conn.recv()
            except (EOFError, OSError):
                break
            if not msg or msg[0] == 'shutdown':
                break

            _kind, task, payload = msg
            try:
                result = _execute_task(task, payload, conn)
                conn.send(('ok', result))
            except Exception as exc:  # noqa: BLE001
                try:
                    conn.send(('error', type(exc).__name__, str(exc)))
                except (BrokenPipeError, EOFError, OSError):
                    break
            finally:
                try:
                    from utils.mem_utils import release_memory
                    release_memory()
                except Exception:  # noqa: BLE001
                    pass
                jobs_done += 1

            if max_jobs > 0 and jobs_done >= max_jobs:
                break
    finally:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass


def _reconstruct_error(exc_type_name, message):
    if exc_type_name == 'AlignmentError':
        from utils.lyrics_align import AlignmentError
        return AlignmentError(message)
    if exc_type_name == 'FileNotFoundError':
        return FileNotFoundError(message)
    if exc_type_name == 'ValueError':
        return ValueError(message)
    return RuntimeError(f'{exc_type_name}: {message}' if exc_type_name else message)


class MLSubprocessRunner:
    """Manages a single serialized ``spawn`` ML worker process."""

    def __init__(self, idle_seconds=None, max_jobs=None, default_timeout=None):
        self.idle_seconds = IDLE_SHUTDOWN_SECONDS if idle_seconds is None else int(idle_seconds)
        self.max_jobs = MAX_JOBS_PER_PROCESS if max_jobs is None else int(max_jobs)
        self.default_timeout = JOB_TIMEOUT_SECONDS if default_timeout is None else int(default_timeout)
        self._lock = threading.Lock()
        self._ctx = multiprocessing.get_context('spawn')
        self._proc = None
        self._conn = None
        self._jobs_run = 0
        self._last_used = 0.0

    def _is_alive_locked(self):
        return self._proc is not None and self._proc.is_alive() and self._conn is not None

    def _spawn_locked(self):
        self._stop_locked(graceful=False)
        _apply_env_defaults()
        parent_conn, child_conn = self._ctx.Pipe(duplex=True)
        proc = self._ctx.Process(
            target=_worker_main,
            args=(child_conn, self.idle_seconds, self.max_jobs),
            name='rainy-ml-worker',
            daemon=True,
        )
        try:
            proc.start()
        except Exception:
            try:
                parent_conn.close()
            except Exception:  # noqa: BLE001
                pass
            try:
                child_conn.close()
            except Exception:  # noqa: BLE001
                pass
            raise
        # Close child end in parent so child death immediately surfaces as EOF.
        try:
            child_conn.close()
        except Exception:  # noqa: BLE001
            pass
        self._proc = proc
        self._conn = parent_conn
        self._jobs_run = 0
        self._last_used = time.monotonic()

    def _stop_locked(self, graceful=True):
        proc = self._proc
        conn = self._conn
        self._proc = None
        self._conn = None
        self._jobs_run = 0

        if conn is not None:
            if graceful and proc is not None and proc.is_alive():
                try:
                    conn.send(('shutdown',))
                except Exception:  # noqa: BLE001
                    pass
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass

        if proc is not None:
            if graceful and proc.is_alive():
                proc.join(timeout=5.0)
            if proc.is_alive():
                try:
                    proc.terminate()
                except Exception:  # noqa: BLE001
                    pass
                proc.join(timeout=3.0)
            if proc.is_alive():
                try:
                    proc.kill()
                except Exception:  # noqa: BLE001
                    pass
                proc.join(timeout=1.0)
            else:
                try:
                    proc.join(timeout=0.5)
                except Exception:  # noqa: BLE001
                    pass

    def _ensure_worker_locked(self):
        if self._is_alive_locked():
            if self.max_jobs > 0 and self._jobs_run >= self.max_jobs:
                self._stop_locked(graceful=True)
            elif self.idle_seconds > 0 and (time.monotonic() - self._last_used) >= max(1.0, self.idle_seconds - 5.0):
                # Avoid racing with the child's own idle exit.
                self._stop_locked(graceful=True)
        if not self._is_alive_locked():
            self._spawn_locked()

    def run(self, task, payload, on_progress=None, timeout=None):
        """Run one ML task serially in the child process and return its result."""
        effective_timeout = self.default_timeout if timeout is None else float(timeout)
        with self._lock:
            for attempt in range(2):
                self._ensure_worker_locked()
                try:
                    self._conn.send(('run', task, payload))
                    break
                except (BrokenPipeError, EOFError, OSError):
                    # Child exited right before send (e.g. idle timeout); respawn once.
                    self._stop_locked(graceful=False)
                    if attempt == 1:
                        raise RuntimeError(f'Failed to send {task} to ML worker subprocess')

            deadline = time.monotonic() + effective_timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self._stop_locked(graceful=False)
                    raise RuntimeError(f'ML worker timed out after {effective_timeout:.0f}s during {task}')

                wait = min(1.0, remaining)
                try:
                    ready = self._conn.poll(wait)
                except (EOFError, OSError) as exc:
                    exitcode = self._proc.exitcode if self._proc is not None else None
                    self._stop_locked(graceful=False)
                    raise RuntimeError(
                        f'ML worker pipe failed (exitcode={exitcode}) during {task}: {exc}'
                    ) from exc

                if not ready:
                    if self._proc is None or not self._proc.is_alive():
                        # One final non-blocking check in case the result arrived right as child exited.
                        try:
                            ready = self._conn is not None and self._conn.poll(0)
                        except (EOFError, OSError):
                            ready = False
                        if not ready:
                            exitcode = self._proc.exitcode if self._proc is not None else None
                            self._stop_locked(graceful=False)
                            raise RuntimeError(
                                f'ML worker process exited unexpectedly (exitcode={exitcode}) during {task}'
                            )
                    else:
                        continue

                try:
                    msg = self._conn.recv()
                except (EOFError, OSError) as exc:
                    exitcode = self._proc.exitcode if self._proc is not None else None
                    self._stop_locked(graceful=False)
                    raise RuntimeError(
                        f'ML worker process died unexpectedly (exitcode={exitcode}) during {task}'
                    ) from exc

                kind = msg[0]
                if kind == 'progress':
                    if on_progress is not None:
                        try:
                            on_progress(*msg[1:])
                        except Exception:  # noqa: BLE001
                            pass
                    continue

                self._last_used = time.monotonic()
                self._jobs_run += 1
                reached_cap = self.max_jobs > 0 and self._jobs_run >= self.max_jobs
                if reached_cap:
                    # Child is exiting on its own after this job; reap cleanly.
                    self._stop_locked(graceful=True)

                if kind == 'ok':
                    return msg[1]
                if kind == 'error':
                    raise _reconstruct_error(msg[1], msg[2])
                self._stop_locked(graceful=False)
                raise RuntimeError(f'Unexpected message from ML worker: {kind!r}')

    def shutdown_if_idle(self):
        """Shut down the child if it has been idle for ``idle_seconds`` (non-blocking)."""
        if not self._lock.acquire(blocking=False):
            return False
        try:
            if self._proc is None:
                return False
            if not self._proc.is_alive():
                self._stop_locked(graceful=False)
                return True
            if self.idle_seconds > 0 and (time.monotonic() - self._last_used) >= self.idle_seconds:
                self._stop_locked(graceful=True)
                return True
            return False
        finally:
            self._lock.release()

    def shutdown(self):
        """Forcefully shut down the ML worker subprocess (if running)."""
        with self._lock:
            if self._proc is not None or self._conn is not None:
                self._stop_locked(graceful=True)


_default_runner = MLSubprocessRunner()
atexit.register(_default_runner.shutdown)


def run_enrich_audio(file_path, need_audio, need_tags, on_progress=None, timeout=None):
    return _default_runner.run(
        'enrich_audio',
        (file_path, bool(need_audio), bool(need_tags)),
        on_progress=on_progress,
        timeout=timeout,
    )


def run_align_lyrics(audio_path, synced_lrc, on_progress=None, timeout=None):
    return _default_runner.run(
        'align_lyrics',
        (audio_path, synced_lrc),
        on_progress=on_progress,
        timeout=timeout,
    )


def run_analyse_lightshow(file_path, tags=None, timeout=None):
    return _default_runner.run(
        'analyse_lightshow',
        (file_path, tags),
        timeout=timeout,
    )


def shutdown_if_idle():
    return _default_runner.shutdown_if_idle()


def shutdown():
    _default_runner.shutdown()
