"""Small in-process sliding-window rate limiter.

State is per worker process (gunicorn runs several), so the effective limit is
up to ``workers x limit``. Good enough to blunt brute force on a single host;
Phase 4 moves this to a shared store (Redis).
"""
import threading
import time
from collections import deque

MAX_KEYS = 10_000
SWEEP_INTERVAL = 300.0

_hits = {}
_windows = {}
_lock = threading.Lock()
_last_sweep = 0.0


def _sweep(now, force=False):
    global _last_sweep
    if not force and now - _last_sweep < SWEEP_INTERVAL:
        return
    _last_sweep = now
    expired = [
        k for k, q in _hits.items()
        if not q or now - q[-1] > _windows.get(k, 3600)
    ]
    for key in expired:
        _hits.pop(key, None)
        _windows.pop(key, None)


def _evict_if_full(now):
    if len(_hits) < MAX_KEYS:
        return
    _sweep(now, force=True)
    while len(_hits) >= MAX_KEYS:
        oldest = next(iter(_hits))
        _hits.pop(oldest, None)
        _windows.pop(oldest, None)


def check(key, limit, window_seconds):
    """Record one attempt. Returns (allowed, retry_after_seconds)."""
    now = time.monotonic()
    with _lock:
        _sweep(now)
        q = _hits.get(key)
        if q is None:
            _evict_if_full(now)
            q = deque()
            _hits[key] = q
        else:
            # Refresh recency so oldest entries are evicted first when at capacity.
            _hits[key] = _hits.pop(key)
        _windows[key] = max(_windows.get(key, 0), window_seconds)
        while q and now - q[0] > window_seconds:
            q.popleft()
        if len(q) >= limit:
            return False, max(1, int(window_seconds - (now - q[0])))
        q.append(now)
        return True, 0


def peek_blocked(key, limit, window_seconds):
    """True if key is already at its limit (does not record an attempt)."""
    now = time.monotonic()
    with _lock:
        _sweep(now)
        q = _hits.get(key)
        if not q:
            _hits.pop(key, None)
            _windows.pop(key, None)
            return False
        while q and now - q[0] > window_seconds:
            q.popleft()
        if not q:
            _hits.pop(key, None)
            _windows.pop(key, None)
            return False
        return len(q) >= limit


def reset(key):
    with _lock:
        _hits.pop(key, None)
        _windows.pop(key, None)
