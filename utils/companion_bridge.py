"""Remote Companion Bridge Hub — streams Light Show BLE frames & RPCs over SSE.

Lets a Rainy Companion desktop client (macOS / Linux / Windows) act as a remote
Bluetooth LE bridge for Rainy servers that lack a Bluetooth radio (or live far
from the user's desk strips).

Transport design (matches routes/connect.py's SSE pattern):
  - Companion opens ``GET /api/music/lightshow/hardware/bridge/stream`` and
    receives compact Server-Sent Events (``rgb``, ``blackout``, ``test``,
    ``scan``, ``sync_targets``) with < 5 ms wake latency.
  - Companion POSTs device inventory, live BLE status, and ``scan``/``test``
    RPC responses back to ``POST /api/music/lightshow/hardware/bridge/report``.
  - ``rgb`` frames are coalesced per address (latest-frame-wins) and rate-limited
    to <= 20 Hz so network links and BLE chips never build up latency queues.
"""
from collections import deque
import json
import re
import threading
import time
import uuid

STREAM_PING_SECONDS = 15.0
STREAM_MAX_SECONDS = 300.0
MIN_SSE_FRAME_INTERVAL_S = 0.05  # 20 Hz max per strip over SSE
MAX_PENDING_EVENTS = 256
MAX_BLE_STATUS_ENTRIES = 64
MAX_BLE_ADDR_LEN = 64
MAX_BLE_ERROR_LEN = 200

_BRIDGE_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')


def _sanitize_ble_status(raw_status, now):
    """Bound and normalize a companion ble_status dict."""
    clean = {}
    if not isinstance(raw_status, dict):
        return clean
    for addr, info in raw_status.items():
        if len(clean) >= MAX_BLE_STATUS_ENTRIES:
            break
        if not isinstance(info, dict):
            continue
        key = str(addr).strip().upper()[:MAX_BLE_ADDR_LEN]
        if not key:
            continue
        err = str(info.get('last_error') or '').strip()[:MAX_BLE_ERROR_LEN] or None
        clean[key] = {
            'state': str(info.get('state') or 'disconnected')[:32],
            'last_error': err,
            'updated_at': info.get('updated_at', now),
        }
    return clean


def normalize_bridge_id(value):
    """Return a validated bridge_id string (or '' for local server)."""
    if value is None:
        return ''
    s = str(value).strip()
    if not s:
        return ''
    if not _BRIDGE_ID_RE.match(s):
        raise ValueError('Invalid companion bridge ID')
    return s


def _sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


class _PendingRPC:
    def __init__(self):
        self.event = threading.Event()
        self.payload = None


class _BridgeConnection:
    def __init__(self, bridge_id, name, os_name):
        now = time.time()
        self.bridge_id = bridge_id
        self.name = (name or bridge_id)[:80]
        self.os_name = (os_name or 'unknown')[:32]
        self.connected_at = now
        self.last_seen = now
        self.ble_ready = True
        self.ble_error = None
        self.devices = []        # latest discovered nearby BLE devices
        self.ble_status = {}     # address -> { state, last_error, updated_at }

        self.cond = threading.Condition()
        self.pending_events = deque(maxlen=MAX_PENDING_EVENTS)  # (event_name, dict)
        self.pending_rgb = {}          # address -> dict
        self.last_rgb_sent = {}        # address -> monotonic ts
        self.closed = False

    def snapshot(self):
        return {
            'bridge_id': self.bridge_id,
            'name': self.name,
            'os': self.os_name,
            'online': not self.closed,
            'ble_ready': bool(self.ble_ready),
            'ble_error': self.ble_error,
            'devices': list(self.devices),
            'ble_status': dict(self.ble_status),
            'connected_at': self.connected_at,
            'last_seen': self.last_seen,
        }


class CompanionBridgeHub:
    """In-process registry & SSE dispatcher for connected Rainy Companion bridges."""

    def __init__(self):
        self._lock = threading.Lock()
        self._bridges = {}       # bridge_id -> _BridgeConnection
        self._rpcs = {}          # req_id -> _PendingRPC

    def open_connection(self, bridge_id, name='', os_name=''):
        bid = normalize_bridge_id(bridge_id)
        if not bid:
            raise ValueError('bridge_id is required')
        conn = _BridgeConnection(bid, name, os_name)
        old = None
        with self._lock:
            old = self._bridges.get(bid)
            if old is not None:
                # Carry forward cached inventory across routine 5-min SSE reconnects.
                conn.ble_ready = old.ble_ready
                conn.ble_error = (str(old.ble_error)[:MAX_BLE_ERROR_LEN] if old.ble_error else None)
                conn.devices = list(old.devices[:MAX_BLE_STATUS_ENTRIES])
                conn.ble_status = _sanitize_ble_status(old.ble_status, conn.connected_at)
            self._bridges[bid] = conn
        if old is not None:
            with old.cond:
                old.closed = True
                old.cond.notify_all()
        return conn

    def close_connection(self, conn):
        with conn.cond:
            conn.closed = True
            conn.cond.notify_all()
        with self._lock:
            if self._bridges.get(conn.bridge_id) is conn:
                del self._bridges[conn.bridge_id]

    def list_bridges(self):
        with self._lock:
            items = [c.snapshot() for c in self._bridges.values() if not c.closed]
        items.sort(key=lambda b: (b['name'].lower(), b['bridge_id']))
        return items

    def get_bridge(self, bridge_id):
        with self._lock:
            conn = self._bridges.get(bridge_id)
            return conn if (conn is not None and not conn.closed) else None

    def get_ble_status_for(self, bridge_id, address):
        conn = self.get_bridge(bridge_id)
        if conn is None:
            return {'state': 'offline', 'last_error': 'Companion bridge is offline'}
        st = conn.ble_status.get(address)
        if st:
            return dict(st)
        if not conn.ble_ready:
            return {'state': 'error', 'last_error': conn.ble_error or 'Bluetooth unavailable on companion'}
        return {'state': 'disconnected', 'last_error': None}

    def handle_report(self, payload):
        """Process a status / device-inventory / RPC reply POST from a companion."""
        bid = normalize_bridge_id(payload.get('bridge_id'))
        if not bid:
            raise ValueError('bridge_id is required')
        now = time.time()
        with self._lock:
            conn = self._bridges.get(bid)
            if conn is not None:
                conn.last_seen = now
                if payload.get('name'):
                    conn.name = str(payload['name']).strip()[:80] or conn.name
                if payload.get('os'):
                    conn.os_name = str(payload['os']).strip()[:32] or conn.os_name
                if 'ble_ready' in payload:
                    conn.ble_ready = bool(payload['ble_ready'])
                if 'ble_error' in payload:
                    err_s = str(payload.get('ble_error') or '').strip()[:MAX_BLE_ERROR_LEN]
                    conn.ble_error = err_s or None
                if isinstance(payload.get('devices'), list):
                    clean_devs = []
                    for d in payload['devices'][:MAX_BLE_STATUS_ENTRIES]:
                        if not isinstance(d, dict) or not d.get('address'):
                            continue
                        clean_devs.append({
                            'address': str(d['address']).strip().upper()[:MAX_BLE_ADDR_LEN],
                            'name': str(d.get('name') or d['address']).strip()[:80],
                            'rssi': int(d['rssi']) if isinstance(d.get('rssi'), (int, float)) else None,
                            'supported': bool(d.get('supported')),
                            'suggested_protocol': str(d.get('suggested_protocol') or 'elk_bledob').strip().lower(),
                        })
                    conn.devices = clean_devs
                if isinstance(payload.get('ble_status'), dict):
                    clean_st = _sanitize_ble_status(payload['ble_status'], now)
                    for info in clean_st.values():
                        info['updated_at'] = now
                    conn.ble_status = clean_st

            req_id = str(payload.get('req_id') or '').strip()
            rpc = self._rpcs.get(req_id) if req_id else None

        if rpc is not None:
            rpc.payload = payload
            rpc.event.set()
        return conn is not None

    def submit_rgb(self, bridge_id, address, protocol, r, g, b, color_order='rgb', brightness_pct=100):
        conn = self.get_bridge(bridge_id)
        if conn is None:
            return False
        frame = {
            'a': address,
            'p': protocol,
            'r': int(r),
            'g': int(g),
            'b': int(b),
            'o': color_order or 'rgb',
            'br': max(1, min(100, int(round(brightness_pct)))),
        }
        with conn.cond:
            conn.pending_rgb[address] = frame
            conn.cond.notify()
        return True

    def submit_blackout(self, bridge_id, address, protocol, color_order='rgb', power_off=True):
        conn = self.get_bridge(bridge_id)
        if conn is None:
            return False
        evt = {
            'a': address,
            'p': protocol,
            'o': color_order or 'rgb',
            'off': bool(power_off),
        }
        with conn.cond:
            conn.pending_rgb.pop(address, None)
            conn.pending_events.append(('blackout', evt))
            conn.cond.notify()
        return True

    def sync_active_targets(self, targets):
        """Tell every online companion which BLE addresses remain enabled."""
        by_bridge = {}
        for t in targets:
            bid = (t.get('bridge_id') or '').strip()
            if bid:
                by_bridge.setdefault(bid, []).append(t['host'])
        with self._lock:
            conns = list(self._bridges.values())
        for conn in conns:
            if conn.closed:
                continue
            addrs = by_bridge.get(conn.bridge_id, [])
            keep = set(addrs)
            with conn.cond:
                for stale in [a for a in conn.last_rgb_sent if a not in keep]:
                    del conn.last_rgb_sent[stale]
                for stale in [a for a in conn.pending_rgb if a not in keep]:
                    del conn.pending_rgb[stale]
                conn.pending_events.append(('sync_targets', {'addresses': addrs}))
                conn.cond.notify()

    def request_scan(self, bridge_id, timeout=5.0, include_all=False, protocol=''):
        conn = self.get_bridge(bridge_id)
        if conn is None:
            raise RuntimeError(
                f'Companion bridge "{bridge_id}" is offline. '
                'Start Rainy Companion on that computer and try again.'
            )
        timeout = max(2.0, min(10.0, float(timeout)))
        req_id = uuid.uuid4().hex[:12]
        rpc = _PendingRPC()
        with self._lock:
            self._rpcs[req_id] = rpc
        try:
            with conn.cond:
                conn.pending_events.append(('scan', {
                    'req_id': req_id,
                    'timeout': timeout,
                    'include_all': bool(include_all),
                    'protocol': (protocol or '').strip().lower(),
                }))
                conn.cond.notify()
            if not rpc.event.wait(timeout=timeout + 8.0):
                raise RuntimeError(
                    f'Timed out waiting for Bluetooth scan from companion "{conn.name}".'
                )
            res = rpc.payload or {}
            if res.get('error'):
                raise RuntimeError(str(res['error']))
            return list(conn.devices if isinstance(res.get('devices'), list) else (res.get('devices') or []))
        finally:
            with self._lock:
                self._rpcs.pop(req_id, None)

    def request_test(self, bridge_id, address, protocol, color_order='rgb', brightness=0.85, duration=2.0):
        conn = self.get_bridge(bridge_id)
        if conn is None:
            raise RuntimeError(
                f'Companion bridge "{bridge_id}" is offline. '
                'Start Rainy Companion on that computer and try again.'
            )
        bri_pct = max(1, min(100, int(round(float(brightness) * 100.0))))
        req_id = uuid.uuid4().hex[:12]
        rpc = _PendingRPC()
        with self._lock:
            self._rpcs[req_id] = rpc
        try:
            with conn.cond:
                conn.pending_events.append(('test', {
                    'req_id': req_id,
                    'a': address,
                    'p': protocol,
                    'o': color_order or 'rgb',
                    'br': bri_pct,
                    'dur': float(duration),
                }))
                conn.cond.notify()
            if not rpc.event.wait(timeout=18.0):
                raise RuntimeError(
                    f'Timed out waiting for test sweep from companion "{conn.name}".'
                )
            res = rpc.payload or {}
            if res.get('error') or res.get('ok') is False:
                raise RuntimeError(str(res.get('error') or 'Companion test failed'))
            return True
        finally:
            with self._lock:
                self._rpcs.pop(req_id, None)

    def stream_events(self, conn):
        """Yield SSE chunks for a connected companion until timeout or disconnect."""
        try:
            started = pinged = time.monotonic()
            deadline = started + STREAM_MAX_SECONDS
            yield "retry: 1500\n" + _sse('open', {'bridge_id': conn.bridge_id})
            while not conn.closed and time.monotonic() < deadline:
                out_chunks = []
                wait_s = STREAM_PING_SECONDS
                with conn.cond:
                    while conn.pending_events:
                        ev_name, ev_data = conn.pending_events.popleft()
                        out_chunks.append(_sse(ev_name, ev_data))

                    now_m = time.monotonic()
                    ready_addrs = []
                    min_delay = None
                    for addr, frame in list(conn.pending_rgb.items()):
                        since = now_m - conn.last_rgb_sent.get(addr, 0.0)
                        if since >= MIN_SSE_FRAME_INTERVAL_S:
                            ready_addrs.append((addr, frame))
                        else:
                            rem = MIN_SSE_FRAME_INTERVAL_S - since
                            if min_delay is None or rem < min_delay:
                                min_delay = rem
                    for addr, frame in ready_addrs:
                        conn.pending_rgb.pop(addr, None)
                        conn.last_rgb_sent[addr] = now_m
                        out_chunks.append(_sse('rgb', frame))

                    if not out_chunks and not conn.closed:
                        since_ping = now_m - pinged
                        wait_ping = max(0.1, STREAM_PING_SECONDS - since_ping)
                        wait_s = min(wait_ping, min_delay) if min_delay is not None else wait_ping
                        conn.cond.wait(timeout=wait_s)

                if out_chunks:
                    now_m = time.monotonic()
                    conn.last_seen = time.time()
                    pinged = now_m
                    for chunk in out_chunks:
                        yield chunk
                else:
                    now_m = time.monotonic()
                    if now_m - pinged >= STREAM_PING_SECONDS:
                        conn.last_seen = time.time()
                        pinged = now_m
                        yield ": ping\n\n"
        finally:
            self.close_connection(conn)


_hub = CompanionBridgeHub()


def get_companion_bridge_hub():
    return _hub
