"""Deterministic regression tests for backend memory-leak & resource-cleanup fixes.

All tests are self-contained, fast, and mock out external I/O (network, BLE,
Remotion, ML runtimes, database calls) so they run reliably on any host.
"""
import asyncio
from collections import deque
import json
import os
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest


@pytest.fixture(autouse=True)
def _disable_background_workers(monkeypatch):
    """Prevent Flask before_request hooks from spawning background worker threads."""
    import app as app_module

    for flag in (
        "_import_worker_started",
        "_enrichment_worker_started",
        "_sync_worker_started",
        "_lightshow_worker_started",
        "_lyrics_worker_started",
        "_ytdlp_worker_started",
        "_radio_worker_started",
        "_wrapped_worker_started",
    ):
        if hasattr(app_module, flag):
            monkeypatch.setattr(app_module, flag, True)


# ---------------------------------------------------------------------------
# 1. utils/ratelimit.py
# ---------------------------------------------------------------------------

class TestRateLimitBounds:
    def _reset_state(self, rl):
        with rl._lock:
            rl._hits.clear()
            rl._windows.clear()
            rl._last_sweep = 0.0

    def test_hard_key_cap_and_lru_eviction(self, monkeypatch):
        from utils import ratelimit as rl

        self._reset_state(rl)
        monkeypatch.setattr(rl, "MAX_KEYS", 20)
        now = [1000.0]
        monkeypatch.setattr(rl.time, "monotonic", lambda: now[0])

        try:
            for i in range(20):
                allowed, _ = rl.check(f"k-{i}", limit=5, window_seconds=60)
                assert allowed is True
                now[0] += 0.01

            # Refresh k-0 so it is no longer the oldest entry
            assert rl.check("k-0", limit=5, window_seconds=60)[0] is True

            # Insert 15 more distinct keys beyond MAX_KEYS
            for i in range(20, 35):
                assert rl.check(f"k-{i}", limit=5, window_seconds=60)[0] is True
                now[0] += 0.01

            with rl._lock:
                assert len(rl._hits) <= 20
                assert len(rl._windows) <= 20
                assert set(rl._hits.keys()) == set(rl._windows.keys())
                # Refreshed key survived while untouched early keys were evicted
                assert "k-0" in rl._hits
                assert "k-1" not in rl._hits
        finally:
            self._reset_state(rl)

    def test_window_based_sweep(self, monkeypatch):
        from utils import ratelimit as rl

        self._reset_state(rl)
        now = [2000.0]
        monkeypatch.setattr(rl.time, "monotonic", lambda: now[0])

        try:
            rl.check("short", limit=5, window_seconds=10)
            rl.check("long", limit=5, window_seconds=120)

            now[0] += 30.0
            with rl._lock:
                rl._sweep(now[0], force=True)
                assert "short" not in rl._hits
                assert "short" not in rl._windows
                assert "long" in rl._hits
                assert "long" in rl._windows
        finally:
            self._reset_state(rl)

    def test_peek_blocked_removes_empty_deques(self, monkeypatch):
        from utils import ratelimit as rl

        self._reset_state(rl)
        now = [3000.0]
        monkeypatch.setattr(rl.time, "monotonic", lambda: now[0])

        try:
            # Already-empty deque should be cleaned up on peek
            with rl._lock:
                rl._hits["empty-key"] = deque()
                rl._windows["empty-key"] = 60
            assert rl.peek_blocked("empty-key", limit=2, window_seconds=60) is False
            with rl._lock:
                assert "empty-key" not in rl._hits
                assert "empty-key" not in rl._windows

            # Expired entries popped to empty should also remove the key
            rl.check("expiring-key", limit=2, window_seconds=10)
            assert rl.peek_blocked("expiring-key", limit=1, window_seconds=10) is True
            now[0] += 20.0
            assert rl.peek_blocked("expiring-key", limit=1, window_seconds=10) is False
            with rl._lock:
                assert "expiring-key" not in rl._hits
                assert "expiring-key" not in rl._windows
        finally:
            self._reset_state(rl)


# ---------------------------------------------------------------------------
# 2. models/session.py
# ---------------------------------------------------------------------------

class TestSessionCacheBounds:
    def _clear(self, sess_mod):
        with sess_mod._lock:
            sess_mod._cache.clear()
            sess_mod._touched.clear()
            sess_mod._last_prune = 0.0

    def test_cache_and_touched_capped_and_swept(self, monkeypatch):
        from models import session as sess_mod

        self._clear(sess_mod)
        monkeypatch.setattr(sess_mod, "_CACHE_MAX_SIZE", 10)
        now = [5000.0]
        monkeypatch.setattr(sess_mod.time, "monotonic", lambda: now[0])

        def fake_execute(query, params=None, fetch_one=False, fetch_all=False):
            if fetch_one:
                return {"user_id": 42}
            return None

        monkeypatch.setattr(sess_mod.Database, "execute_query", staticmethod(fake_execute))

        try:
            for i in range(25):
                uid = sess_mod.SessionModel.validate(f"tok-{i}", 3600)
                assert uid == 42
                now[0] += 0.01

            with sess_mod._lock:
                assert len(sess_mod._cache) <= 10
                assert len(sess_mod._touched) <= 10

            # Advance past _CACHE_TTL but below _TOUCH_INTERVAL
            now[0] += sess_mod._CACHE_TTL + 1.0
            with sess_mod._lock:
                sess_mod._prune_locked(now[0], force=True)
                assert len(sess_mod._cache) == 0
                assert len(sess_mod._touched) > 0

            # Advance past _TOUCH_INTERVAL
            now[0] += sess_mod._TOUCH_INTERVAL + 1.0
            with sess_mod._lock:
                sess_mod._prune_locked(now[0], force=True)
                assert len(sess_mod._touched) == 0
        finally:
            self._clear(sess_mod)

    def test_touched_popped_on_db_miss(self, monkeypatch):
        from models import session as sess_mod

        self._clear(sess_mod)
        now = [6000.0]
        monkeypatch.setattr(sess_mod.time, "monotonic", lambda: now[0])

        db_row = [{"user_id": 7}]

        def fake_execute(query, params=None, fetch_one=False, fetch_all=False):
            if fetch_one:
                return db_row[0]
            return None

        monkeypatch.setattr(sess_mod.Database, "execute_query", staticmethod(fake_execute))

        try:
            token = "revoked-token"
            h = sess_mod._hash(token)
            assert sess_mod.SessionModel.validate(token, 3600) == 7
            with sess_mod._lock:
                assert h in sess_mod._cache
                assert h in sess_mod._touched

            # Expire cache entry and revoke row in DB
            now[0] += sess_mod._CACHE_TTL + 2.0
            db_row[0] = None
            assert sess_mod.SessionModel.validate(token, 3600) is None
            with sess_mod._lock:
                assert h not in sess_mod._cache
                assert h not in sess_mod._touched
        finally:
            self._clear(sess_mod)


# ---------------------------------------------------------------------------
# 3. models/sqlite_backend.py
# ---------------------------------------------------------------------------

class TestSqliteTranslateCache:
    def test_caches_short_queries_and_bypasses_long_queries(self):
        from models import sqlite_backend as sb

        sb._translate_cached.cache_clear()

        short_sql = "SELECT id, title FROM songs WHERE id = %s"
        res1 = sb.translate(short_sql)
        info1 = sb._translate_cached.cache_info()
        assert info1.misses == 1
        assert info1.hits == 0
        assert info1.currsize == 1

        res2 = sb.translate(short_sql)
        info2 = sb._translate_cached.cache_info()
        assert res1 == res2
        assert info2.hits == 1
        assert info2.currsize == 1

        # Build a query strictly longer than _TRANSLATE_CACHE_MAX_LEN (2048)
        placeholders = ", ".join(["%s"] * 700)
        long_sql = f"SELECT id FROM songs WHERE id IN ({placeholders})"
        assert len(long_sql) > sb._TRANSLATE_CACHE_MAX_LEN

        long_res = sb.translate(long_sql)
        info3 = sb._translate_cached.cache_info()
        assert len(long_res) == 1
        assert "?" in long_res[0] and "%s" not in long_res[0]
        # Cache stats untouched by oversized query
        assert info3.hits == info2.hits
        assert info3.misses == info2.misses
        assert info3.currsize == info2.currsize


# ---------------------------------------------------------------------------
# 4. utils/companion_bridge.py
# ---------------------------------------------------------------------------

class TestCompanionBridgeBounds:
    def test_pending_events_bounded_deque(self):
        from utils import companion_bridge as cb

        hub = cb.CompanionBridgeHub()
        conn = hub.open_connection("desk-1", "Desk", "darwin")
        assert conn.pending_events.maxlen == cb.MAX_PENDING_EVENTS

        for i in range(cb.MAX_PENDING_EVENTS + 50):
            with conn.cond:
                conn.pending_events.append(("evt", {"i": i}))

        assert len(conn.pending_events) == cb.MAX_PENDING_EVENTS
        assert conn.pending_events[0] == ("evt", {"i": 50})
        assert conn.pending_events[-1] == ("evt", {"i": cb.MAX_PENDING_EVENTS + 49})

    def test_ble_status_capped_and_truncated_across_reconnects(self):
        from utils import companion_bridge as cb

        hub = cb.CompanionBridgeHub()
        conn1 = hub.open_connection("desk-2", "Desk", "darwin")

        huge_status = {
            f"aa:bb:cc:dd:ee:{i:02x}" + ("X" * 100): {
                "state": "error" + ("Z" * 80),
                "last_error": "E" * 500,
            }
            for i in range(cb.MAX_BLE_STATUS_ENTRIES + 30)
        }
        huge_devices = [
            {"address": f"11:22:33:44:55:{i:02x}", "name": "Strip " + ("N" * 120)}
            for i in range(cb.MAX_BLE_STATUS_ENTRIES + 20)
        ]

        hub.handle_report(
            {
                "bridge_id": "desk-2",
                "ble_ready": True,
                "ble_error": "B" * 500,
                "devices": huge_devices,
                "ble_status": huge_status,
            }
        )

        assert len(conn1.ble_status) == cb.MAX_BLE_STATUS_ENTRIES
        assert len(conn1.devices) == cb.MAX_BLE_STATUS_ENTRIES
        assert len(conn1.ble_error) == cb.MAX_BLE_ERROR_LEN
        for k, v in conn1.ble_status.items():
            assert len(k) <= cb.MAX_BLE_ADDR_LEN
            assert len(v["state"]) <= 32
            assert len(v["last_error"]) <= cb.MAX_BLE_ERROR_LEN

        # Inject oversized state directly onto old conn to verify reconnect sanitization
        conn1.ble_status["EXTRA_" + ("A" * 100)] = {
            "state": "connected",
            "last_error": "X" * 400,
            "updated_at": 1.0,
        }
        conn1.ble_error = "R" * 400

        conn2 = hub.open_connection("desk-2", "Desk", "darwin")
        assert conn1.closed is True
        assert len(conn2.ble_status) <= cb.MAX_BLE_STATUS_ENTRIES
        assert len(conn2.ble_error) <= cb.MAX_BLE_ERROR_LEN
        for k, v in conn2.ble_status.items():
            assert len(k) <= cb.MAX_BLE_ADDR_LEN
            if v["last_error"] is not None:
                assert len(v["last_error"]) <= cb.MAX_BLE_ERROR_LEN

    def test_last_rgb_sent_and_pending_rgb_pruned_on_sync_active_targets(self):
        from utils import companion_bridge as cb

        hub = cb.CompanionBridgeHub()
        conn = hub.open_connection("desk-3", "Desk", "darwin")
        conn.last_rgb_sent["AA:BB:CC:DD:EE:01"] = 100.0
        conn.last_rgb_sent["AA:BB:CC:DD:EE:02"] = 101.0
        conn.pending_rgb["AA:BB:CC:DD:EE:01"] = {"r": 255}
        conn.pending_rgb["AA:BB:CC:DD:EE:02"] = {"r": 128}

        hub.sync_active_targets([
            {"bridge_id": "desk-3", "host": "AA:BB:CC:DD:EE:01"},
        ])

        assert list(conn.last_rgb_sent.keys()) == ["AA:BB:CC:DD:EE:01"]
        assert list(conn.pending_rgb.keys()) == ["AA:BB:CC:DD:EE:01"]
        assert conn.pending_events[-1] == (
            "sync_targets",
            {"addresses": ["AA:BB:CC:DD:EE:01"]},
        )


# ---------------------------------------------------------------------------
# 5. utils/ble_lights.py
# ---------------------------------------------------------------------------

class TestBleLightsBounds:
    def test_discovered_cache_capped_and_ttl_evicted(self, monkeypatch):
        from utils import ble_lights as bl

        monkeypatch.setattr(bl, "DISCOVERED_CACHE_MAX", 8)
        monkeypatch.setattr(bl, "DISCOVERED_CACHE_TTL_S", 60.0)
        now = [1000.0]
        monkeypatch.setattr(bl.time, "monotonic", lambda: now[0])

        transport = bl.BleLightTransport()
        for i in range(15):
            addr = f"AA:BB:CC:DD:EE:{i:02X}"
            transport.cache_device(SimpleNamespace(address=addr))
            now[0] += 1.0

        with transport._lock:
            assert len(transport._discovered_cache) == 8
        # Oldest addresses evicted, newest retained
        assert transport.get_cached_device("AA:BB:CC:DD:EE:00") is None
        assert transport.get_cached_device("AA:BB:CC:DD:EE:0E") is not None

        # Advance past TTL -> evicted on read
        now[0] += 65.0
        assert transport.get_cached_device("AA:BB:CC:DD:EE:0E") is None
        with transport._lock:
            assert "AA:BB:CC:DD:EE:0E" not in transport._discovered_cache

    def test_adhoc_test_sweep_session_evicted_and_closed(self, monkeypatch):
        from utils import ble_lights as bl

        monkeypatch.setattr(bl, "BLEAK_AVAILABLE", True)
        transport = bl.BleLightTransport()

        # Run a dedicated tiny event loop thread cleanly torn down after test
        loop = asyncio.new_event_loop()
        ready = threading.Event()

        def _run():
            asyncio.set_event_loop(loop)
            ready.set()
            loop.run_forever()

        t = threading.Thread(target=_run, daemon=True)
        t.start()
        ready.wait(timeout=2.0)

        closed_addrs = []

        async def fake_sweep(self, **kwargs):
            return None

        async def fake_close(self, power_off=True):
            closed_addrs.append((self.address, power_off))
            self._closed = True

        monkeypatch.setattr(transport, "_ensure_loop", lambda: loop)
        monkeypatch.setattr(bl._DeviceSession, "run_test_sweep", fake_sweep)
        monkeypatch.setattr(bl._DeviceSession, "close", fake_close)

        try:
            # 1) Ad-hoc (non-active) address is evicted & closed
            adhoc_addr = "AA:BB:CC:DD:EE:10"
            transport.run_test_sweep(adhoc_addr, duration=0.1)
            with transport._lock:
                assert adhoc_addr not in transport._sessions

            # Flush loop so scheduled close coroutine executes
            asyncio.run_coroutine_threadsafe(asyncio.sleep(0.05), loop).result(timeout=2.0)
            assert (adhoc_addr, False) in closed_addrs

            # 2) Active address stays in _sessions and is NOT closed
            active_addr = "AA:BB:CC:DD:EE:20"
            transport.sync_active_addresses([active_addr])
            closed_addrs.clear()
            transport.run_test_sweep(active_addr, duration=0.1)
            asyncio.run_coroutine_threadsafe(asyncio.sleep(0.05), loop).result(timeout=2.0)
            with transport._lock:
                assert active_addr in transport._sessions
            assert closed_addrs == []
        finally:
            loop.call_soon_threadsafe(loop.stop)
            t.join(timeout=2.0)
            loop.close()


# ---------------------------------------------------------------------------
# 6. utils/wrapped_worker.py
# ---------------------------------------------------------------------------

class TestWrappedWorkerSubprocessSafety:
    def _setup_worker_mocks(self, monkeypatch, tmp_path, script_code):
        from utils import wrapped_worker as ww

        out_dir = tmp_path / "videos"
        out_dir.mkdir()
        render_script = tmp_path / "fake_render.py"
        render_script.write_text(script_code, encoding="utf-8")

        monkeypatch.setattr(ww.Config, "WRAPPED_VIDEOS_DIR", str(out_dir))
        monkeypatch.setattr(ww, "_RENDER_SCRIPT", str(render_script))
        monkeypatch.setattr(ww, "_REMOTION_DIR", str(tmp_path))
        monkeypatch.setattr(ww, "ensure_remotion_ready", lambda on_progress=None: sys.executable)
        monkeypatch.setattr(
            ww,
            "compile_wrapped_story",
            lambda **kwargs: {
                "periodLabel": "2026",
                "themeId": "midnight",
                "outroStyle": "classic",
                "aspect": "vertical",
                "scenes": [{"id": "intro"}],
                "audioCues": [{"title": "Track A", "artist": "Artist A"}],
                "topSongs": [{"title": "Track A"}],
                "topArtists": [{"name": "Artist A"}],
                "archetype": {"key": "explorer"},
                "totalMinutes": 123,
                "totalPlays": 45,
                "style": "auto",
            },
        )
        return ww

    def test_large_stderr_does_not_deadlock_and_closes_pipes(self, monkeypatch, tmp_path):
        # Emit >150 KB to stderr BEFORE writing JSON + creating output MP4
        script = """
import json, os, sys
out_idx = sys.argv.index('--out') + 1
out_path = sys.argv[out_idx]
for i in range(2000):
    sys.stderr.write(f"remotion noisy warning line {i:04d} " + ("x" * 80) + "\\n")
sys.stderr.flush()
with open(out_path, 'wb') as fh:
    fh.write(b'FAKE_MP4')
print(json.dumps({"type": "progress", "percent": 50, "stage": "rendering"}), flush=True)
print(json.dumps({"type": "done", "durationSec": 12.5}), flush=True)
"""
        ww = self._setup_worker_mocks(monkeypatch, tmp_path, script)
        monkeypatch.setattr(ww, "RENDER_TIMEOUT", 15)

        seen_procs = []
        orig_popen = ww.subprocess.Popen

        def spy_popen(*args, **kwargs):
            p = orig_popen(*args, **kwargs)
            seen_procs.append(p)
            return p

        monkeypatch.setattr(ww.subprocess, "Popen", spy_popen)

        progress_events = []
        job = {
            "id": 101,
            "user_id": 7,
            "period_type": "year",
            "year": 2026,
            "month": None,
            "aspect": "vertical",
            "style": "auto",
        }
        out_path, duration, meta = ww.render_wrapped_job(
            job, on_progress=lambda pct, msg: progress_events.append((pct, msg))
        )

        assert os.path.isfile(out_path)
        assert duration == 12.5
        assert meta["periodLabel"] == "2026"
        assert any(pct == 50 for pct, _ in progress_events)

        assert len(seen_procs) == 1
        proc = seen_procs[0]
        assert proc.poll() == 0
        assert proc.stdout.closed
        assert proc.stderr.closed

    def test_timeout_kills_child_process_and_closes_pipes(self, monkeypatch, tmp_path):
        script = """
import time, sys
sys.stderr.write("starting hang...\\n")
sys.stderr.flush()
time.sleep(30)
"""
        ww = self._setup_worker_mocks(monkeypatch, tmp_path, script)
        monkeypatch.setattr(ww, "RENDER_TIMEOUT", 0.35)

        seen_procs = []
        orig_popen = ww.subprocess.Popen

        def spy_popen(*args, **kwargs):
            p = orig_popen(*args, **kwargs)
            seen_procs.append(p)
            return p

        monkeypatch.setattr(ww.subprocess, "Popen", spy_popen)

        job = {
            "id": 102,
            "user_id": 7,
            "period_type": "year",
            "year": 2026,
            "month": None,
            "aspect": "vertical",
            "style": "auto",
        }
        t0 = time.monotonic()
        with pytest.raises(RuntimeError, match="timed out"):
            ww.render_wrapped_job(job)
        elapsed = time.monotonic() - t0
        assert elapsed < 5.0

        assert len(seen_procs) == 1
        proc = seen_procs[0]
        assert proc.poll() is not None
        assert proc.stdout.closed
        assert proc.stderr.closed


# ---------------------------------------------------------------------------
# 7. routes/music.py
# ---------------------------------------------------------------------------

class TestDiscoverPreviewBoundsAndCleanup:
    def _clear_preview_cache(self, music_mod):
        with music_mod._PREVIEW_URL_CACHE_LOCK:
            music_mod._PREVIEW_URL_CACHE.clear()

    def test_preview_cache_bounded_at_200_even_when_all_unexpired(self):
        from routes import music as music_mod

        self._clear_preview_cache(music_mod)
        now = 10_000.0
        try:
            for i in range(250):
                music_mod._preview_cache_set(f"vid_{i}", f"https://example.test/{i}", now=now)

            with music_mod._PREVIEW_URL_CACHE_LOCK:
                assert len(music_mod._PREVIEW_URL_CACHE) == 200
                # Oldest 50 evicted, newest 200 kept
                assert "vid_0" not in music_mod._PREVIEW_URL_CACHE
                assert "vid_49" not in music_mod._PREVIEW_URL_CACHE
                assert "vid_50" in music_mod._PREVIEW_URL_CACHE
                assert "vid_249" in music_mod._PREVIEW_URL_CACHE
        finally:
            self._clear_preview_cache(music_mod)

    def test_discover_preview_closes_upstream_on_retry_and_abort(self, app, monkeypatch):
        import requests
        from routes import music as music_mod
        from utils import ytdlp_manager

        self._clear_preview_cache(music_mod)

        # Bypass auth check inside route by mocking SessionModel.validate
        from models import session as sess_mod
        monkeypatch.setattr(
            sess_mod.SessionModel, "validate", staticmethod(lambda tok, lifetime=3600: 1)
        )

        class FakeUpstreamResponse:
            def __init__(self, status_code, chunks, headers=None):
                self.status_code = status_code
                self._chunks = list(chunks)
                self.headers = headers or {"Content-Type": "audio/mp4"}
                self.closed = False

            def iter_content(self, chunk_size=8192):
                for c in self._chunks:
                    yield c

            def close(self):
                self.closed = True

        class FakeYDL:
            def __init__(self, opts):
                self.opts = opts

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def extract_info(self, url, download=False):
                return {"url": "https://googlevideo.test/fresh-url"}

        monkeypatch.setattr(ytdlp_manager, "YoutubeDL", FakeYDL)

        # Pre-seed stale cached URL so first requests.get gets 403 and triggers retry
        music_mod._preview_cache_set("abc123", "https://googlevideo.test/stale-url")

        first_resp = FakeUpstreamResponse(403, [b"forbidden"])
        retry_resp = FakeUpstreamResponse(200, [b"chunk1", b"chunk2", b"chunk3"])
        responses = [first_resp, retry_resp]

        def fake_get(url, headers=None, stream=True, timeout=15):
            return responses.pop(0)

        monkeypatch.setattr(requests, "get", fake_get)

        client = app.test_client()
        with client.session_transaction() as sess:
            sess["user_id"] = 1
            sess["sid"] = "fake-tok"

        try:
            # 1) Retry closes stale upstream response; full read closes retry response
            resp = client.get("/api/music/discover/preview/abc123")
            assert resp.status_code == 200
            assert first_resp.closed is True
            body = resp.get_data()
            assert body == b"chunk1chunk2chunk3"
            resp.close()
            assert retry_resp.closed is True

            # 2) Early abort (client closes without consuming stream) still closes upstream
            abort_resp = FakeUpstreamResponse(200, [b"a", b"b", b"c"])
            responses.append(abort_resp)
            resp2 = client.get("/api/music/discover/preview/abc123", buffered=False)
            assert resp2.status_code == 200
            # Read only first chunk then close early
            it = iter(resp2.response)
            assert next(it) == b"a"
            resp2.close()
            assert abort_resp.closed is True
        finally:
            self._clear_preview_cache(music_mod)


# ---------------------------------------------------------------------------
# 8. routes/smartmix.py
# ---------------------------------------------------------------------------

class TestSmartMixCacheSweep:
    def test_expired_mix_cache_entries_swept_on_write(self, app, monkeypatch):
        from models import session as sess_mod
        from routes import smartmix as sm
        from utils import mixes as mix_engine
        from utils import mixyoutube

        monkeypatch.setattr(
            sess_mod.SessionModel, "validate", staticmethod(lambda tok, lifetime=3600: 1)
        )
        monkeypatch.setattr(mix_engine, "load_context", lambda uid: {})
        monkeypatch.setattr(mixyoutube, "shelf_provider", lambda uid, ctx: None)
        monkeypatch.setattr(
            mix_engine, "build_mixes", lambda ctx, seed=None, external=None: []
        )
        monkeypatch.setattr(
            mix_engine, "serialize", lambda ctx, raw: [{"id": "mix-1", "songs": []}]
        )

        now = [20_000.0]
        monkeypatch.setattr(sm.time, "time", lambda: now[0])

        with sm._mix_cache_lock:
            sm._mix_cache.clear()
            sm._mix_cache[999] = {"ts": now[0] - sm._MIX_TTL - 10, "seed": 1, "mixes": []}
            sm._mix_cache[998] = {"ts": now[0] - 5, "seed": 2, "mixes": []}

        client = app.test_client()
        with client.session_transaction() as sess:
            sess["user_id"] = 1
            sess["sid"] = "fake-tok"

        try:
            res = client.get("/api/smartmix/mixes")
            assert res.status_code == 200
            with sm._mix_cache_lock:
                assert 999 not in sm._mix_cache  # expired entry swept on write
                assert 998 in sm._mix_cache      # unexpired entry kept
                assert 1 in sm._mix_cache        # newly written entry present
        finally:
            with sm._mix_cache_lock:
                sm._mix_cache.clear()


# ---------------------------------------------------------------------------
# 9. utils/lyrics_align.py & utils/genre_classifier.py
# ---------------------------------------------------------------------------

class TestModelUnloadHelpers:
    def test_lyrics_align_unload_model(self):
        from utils import lyrics_align as la

        orig = la._model
        try:
            la._model = None
            assert la.unload_model() is False

            la._model = object()
            assert la.unload_model() is True
            assert la._model is None
            assert la.unload_model() is False
        finally:
            la._model = orig

    def test_genre_classifier_unload_session(self):
        from utils import genre_classifier as gc_mod

        orig = gc_mod._session
        try:
            gc_mod._session = None
            assert gc_mod.unload_session() is False

            gc_mod._session = object()
            assert gc_mod.unload_session() is True
            assert gc_mod._session is None
            assert gc_mod.unload_session() is False
        finally:
            gc_mod._session = orig


# ---------------------------------------------------------------------------
# 10. routes/playlists.py temp-file streaming cleanup
# ---------------------------------------------------------------------------

class TestPlaylistDownloadTempCleanup:
    def test_download_playlist_cleans_up_temp_zip_on_complete_and_abort(
        self, app, monkeypatch, tmp_path
    ):
        from models import session as sess_mod
        from models.library_access import LibraryAccessModel
        from models.playlist import PlaylistModel
        from models.playlist_share import PlaylistShareModel
        from models.settings import SettingsModel

        monkeypatch.setattr(
            sess_mod.SessionModel, "validate", staticmethod(lambda tok, lifetime=3600: 1)
        )
        monkeypatch.setattr(
            PlaylistModel,
            "get_playlist_by_id",
            staticmethod(lambda pid: {"id": pid, "name": "Test Mix", "owner_user_id": 1}),
        )
        monkeypatch.setattr(
            PlaylistShareModel,
            "can_view",
            staticmethod(lambda uid, pid: True),
        )
        song_file = tmp_path / "track.mp3"
        song_file.write_bytes(b"ID3" + b"\x00" * 1024)
        monkeypatch.setattr(
            PlaylistModel,
            "get_playlist_songs",
            staticmethod(lambda pid: [{"id": 1, "file_path": "track.mp3"}]),
        )
        monkeypatch.setattr(
            LibraryAccessModel,
            "filter_visible",
            staticmethod(lambda uid, songs, playlist_id=None: songs),
        )
        monkeypatch.setattr(SettingsModel, "get_music_path", staticmethod(lambda: str(tmp_path)))

        created_paths = []
        orig_ntf = tempfile.NamedTemporaryFile

        def spy_ntf(*args, **kwargs):
            f = orig_ntf(*args, **kwargs)
            created_paths.append(f.name)
            return f

        monkeypatch.setattr(tempfile, "NamedTemporaryFile", spy_ntf)

        client = app.test_client()
        with client.session_transaction() as sess:
            sess["user_id"] = 1
            sess["sid"] = "fake-tok"

        # 1) Complete download deletes temp zip
        resp = client.get("/api/playlists/42/download")
        assert resp.status_code == 200
        data = resp.get_data()
        resp.close()
        assert data.startswith(b"PK")
        assert len(created_paths) == 1
        assert not os.path.exists(created_paths[0])

        # 2) Early close without reading body also deletes temp zip
        resp2 = client.get("/api/playlists/42/download", buffered=False)
        assert resp2.status_code == 200
        resp2.close()
        assert len(created_paths) == 2
        assert not os.path.exists(created_paths[1])


# ---------------------------------------------------------------------------
# 11. ML subprocess isolation, memory helpers, and Dockerfile/runtime guards
# ---------------------------------------------------------------------------

class TestMLSubprocessAndRuntimeGuards:
    def test_dockerfile_single_worker_and_native_thread_caps(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, "Dockerfile"), "r", encoding="utf-8") as f:
            text = f.read()
        assert '"--workers", "1"' in text
        assert "MALLOC_ARENA_MAX=2" in text
        assert "OMP_NUM_THREADS=2" in text
        assert "OPENBLAS_NUM_THREADS=2" in text

    def test_mem_utils_release_and_trim_safe(self):
        from utils import mem_utils
        mem_utils.trim_malloc()
        mem_utils.clear_cuda_cache()
        mem_utils.release_memory()

    def test_ml_runner_use_subprocess_env_gating(self, monkeypatch):
        from utils import ml_runner

        monkeypatch.delenv("RAINY_ML_SUBPROCESS", raising=False)
        monkeypatch.setenv("PYTEST_CURRENT_TEST", "dummy")
        assert ml_runner.use_subprocess() is False

        monkeypatch.setenv("RAINY_ML_SUBPROCESS", "1")
        assert ml_runner.use_subprocess() is True

        monkeypatch.setenv("RAINY_ML_SUBPROCESS", "0")
        assert ml_runner.use_subprocess() is False

    def test_ml_runner_spawn_isolation_and_max_jobs_recycle(self):
        from utils.ml_runner import MLSubprocessRunner

        runner = MLSubprocessRunner(idle_seconds=30, max_jobs=1)
        try:
            # Running an unknown task exercises the real spawned child + clean error propagation
            with pytest.raises(ValueError):
                runner.run("nonexistent_task", ())
            # Triggering a valid no-op enrich_audio(need_audio=False, need_tags=False)
            res1 = runner.run("enrich_audio", ("dummy.mp3", False, False))
            assert res1["audio"] is None and res1["tags"] is None
            # With max_jobs=1, the child exits right after completing the job
            assert runner._proc is None or not runner._proc.is_alive()
            res2 = runner.run("enrich_audio", ("dummy.mp3", False, False))
            assert res2["audio"] is None and res2["tags"] is None
        finally:
            runner.shutdown()

    def test_audio_load_caps_ffmpeg_threads_and_duration(self, monkeypatch):
        import subprocess as sp
        from utils import audio_load

        seen_cmd = []

        class _FakeProc:
            returncode = 0
            stdout = b"\x00\x00\x00\x00" * 16
            stderr = b""

        def fake_run(cmd, **kwargs):
            seen_cmd.append(cmd)
            return _FakeProc()

        monkeypatch.setattr(sp, "run", fake_run)
        arr = audio_load._ffmpeg_load("fake.m4a", 22050, channels=1)
        assert arr.size == 16
        assert "-threads" in seen_cmd[0]
        assert seen_cmd[0][seen_cmd[0].index("-threads") + 1] == "1"
        assert "-t" in seen_cmd[0]
        assert int(seen_cmd[0][seen_cmd[0].index("-t") + 1]) == audio_load.MAX_DECODE_SECONDS


# ---------------------------------------------------------------------------
# 12. Dedupe single-pass, Radio transient ML skip, Preview single-flight, DB
# ---------------------------------------------------------------------------

class TestRadioImportAndStorageOptimizations:
    def test_dedupe_finalize_computes_sha_and_fingerprint_once(self, monkeypatch):
        from utils import dedupe

        calls = {"sha": 0, "fp": 0, "stored": []}

        def fake_sha(path):
            calls["sha"] += 1
            return "a" * 64

        def fake_fp(path):
            calls["fp"] += 1
            return [1, 2, 3], 180.0

        monkeypatch.setattr(dedupe, "sha256_of", fake_sha)
        monkeypatch.setattr(dedupe, "fingerprint_of", fake_fp)
        monkeypatch.setattr(
            dedupe.Database,
            "execute_query",
            staticmethod(lambda sql, params=None, **kw: [] if kw.get("fetch_all") else None),
        )
        monkeypatch.setattr(
            dedupe,
            "store",
            lambda song_id, sha=None, fingerprint=None, duration=None: calls["stored"].append(
                (song_id, sha, fingerprint, duration)
            ),
        )

        dup = dedupe.finalize_new_song("track.m4a", 42, duration=180.0)
        assert dup is None
        assert calls["sha"] == 1
        assert calls["fp"] == 1
        assert len(calls["stored"]) == 1
        assert calls["stored"][0][0] == 42

    def test_transient_radio_song_skips_lightshow_and_lyrics_words_enqueue(self, app, monkeypatch):
        from models import session as sess_mod
        from models.library_access import LibraryAccessModel
        from models.lightshow_job import LightshowJobModel
        from models.lyrics_job import LyricsJobModel
        from models.song import SongModel
        from utils import lightshow_worker, lyrics_worker

        enqueued = []
        monkeypatch.setattr(sess_mod.SessionModel, "validate", staticmethod(lambda tok, lifetime=3600: 1))
        monkeypatch.setattr(LibraryAccessModel, "can_play", staticmethod(lambda uid, sid: True))
        monkeypatch.setattr(
            SongModel,
            "get_song_by_id",
            staticmethod(lambda sid: {"id": sid, "title": "Radio Track", "artist": "Art", "transient": 1}),
        )
        monkeypatch.setattr(LightshowJobModel, "get_score", staticmethod(lambda sid: None))
        monkeypatch.setattr(LyricsJobModel, "get_words", staticmethod(lambda sid: None))
        monkeypatch.setattr(lightshow_worker, "enqueue_song", lambda sid, **kw: enqueued.append(("lightshow", sid)))
        monkeypatch.setattr(lyrics_worker, "enqueue_song", lambda sid, **kw: enqueued.append(("lyrics", sid)))

        c = app.test_client()
        with c.session_transaction() as sess:
            sess["user_id"] = 1
            sess["sid"] = "fake-tok"

        r1 = c.get("/api/music/song/77/lightshow")
        assert r1.status_code == 200
        assert r1.get_json().get("pending") is False

        r2 = c.get("/api/music/song/77/lyrics-words")
        assert r2.status_code == 200
        assert r2.get_json().get("pending") is False
        assert enqueued == []

    def test_discover_preview_retries_403_with_range_and_single_flight(self, app, monkeypatch):
        import routes.music as rm
        from models import session as sess_mod
        from utils import ytdlp_manager
        import requests

        monkeypatch.setattr(sess_mod.SessionModel, "validate", staticmethod(lambda tok, lifetime=3600: 1))

        extract_calls = []

        class _FakeYDL:
            def __init__(self, opts):
                pass
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False
            def extract_info(self, url, download=False):
                extract_calls.append(url)
                return {"url": f"https://cdn.example/vid?n={len(extract_calls)}"}

        monkeypatch.setattr(ytdlp_manager, "YoutubeDL", _FakeYDL)

        class _FakeResp:
            def __init__(self, status, body=b"abc"):
                self.status_code = status
                self.headers = {"Content-Type": "audio/mp4", "Content-Length": str(len(body))}
                self._body = body
                self.closed = False

            def iter_content(self, chunk_size=65536):
                yield self._body

            def close(self):
                self.closed = True

        seen_urls = []

        def fake_get(url, headers=None, stream=True, timeout=15):
            seen_urls.append(url)
            if url.endswith("?n=1"):
                return _FakeResp(403)
            return _FakeResp(206, b"audio")

        monkeypatch.setattr(requests, "get", fake_get)

        with rm._PREVIEW_URL_CACHE_LOCK:
            rm._PREVIEW_URL_CACHE.clear()

        c = app.test_client()
        with c.session_transaction() as sess:
            sess["user_id"] = 1
            sess["sid"] = "fake-tok"

        resp = c.get("/api/music/discover/preview/dQw4w9WgXcQ", headers={"Range": "bytes=0-4"})
        assert resp.status_code == 206
        assert resp.get_data() == b"audio"
        resp.close()
        assert len(extract_calls) == 2
        assert len(seen_urls) == 2

    def test_playback_state_caps_queue_length(self, monkeypatch):
        from models.playback_state import PlaybackStateModel, MAX_QUEUE_ITEMS

        captured = {}

        def fake_exec(sql, params=None, **kw):
            captured["params"] = params
            return None

        monkeypatch.setattr("models.playback_state.Database.execute_query", staticmethod(fake_exec))
        big_queue = list(range(MAX_QUEUE_ITEMS + 250))
        PlaybackStateModel.save_state(1, 10, 12.0, big_queue, MAX_QUEUE_ITEMS + 100, False)
        import json as _json
        stored_q = _json.loads(captured["params"][3])
        assert len(stored_q) == MAX_QUEUE_ITEMS
        assert 0 <= captured["params"][4] < MAX_QUEUE_ITEMS

    def test_radio_retry_cooldown_blocks_immediate_requeue(self, tmp_path, monkeypatch):
        from models.database import Database
        from models.radio import RadioTrackModel, RETRY_COOLDOWN_SECONDS
        from config import Config

        assert RETRY_COOLDOWN_SECONDS >= 15
        db_file = str(tmp_path / "cooldown.db")
        monkeypatch.setattr(Config, "DB_BACKEND", "sqlite")
        monkeypatch.setattr(Config, "SQLITE_PATH", db_file)
        Database.close_all()
        try:
            Database.init_db()
            track = {"videoId": "coolvid0001", "title": "T", "artist": "A", "album": "", "duration": 100}
            RadioTrackModel.request([track])
            claimed = RadioTrackModel.claim_next()
            assert claimed is not None and claimed["attempts"] == 1
            RadioTrackModel.fail("coolvid0001", "403")
            # Immediate second request during cooldown must NOT re-queue
            RadioTrackModel.request([track])
            assert RadioTrackModel.claim_next() is None
            row = RadioTrackModel.get_many(["coolvid0001"])["coolvid0001"]
            assert row["status"] == "failed" and row["attempts"] == 1
        finally:
            Database.close_all()

