"""Bluetooth Low Energy RGB LED strip protocols & async GATT transport.

Supports two cheap BLE RGB strip families directly from the Rainy server (and
mirrored 1:1 in the Go companion bridge for servers without Bluetooth):

1. ELK-BLEDOB (LotusLamp X / compatible Magic Lantern):
   - Service UUID:         0000fff0-0000-1000-8000-00805f9b34fb (0xfff0)
   - Write Characteristic: 0000fff3-0000-1000-8000-00805f9b34fb (0xfff3)
   - Time sync:   7e 06 83 HH MM SS DOW 00 ef   (DOW: Mon=1..Sun=7)
   - Power on:    7e 07 04 ff 00 01 02 01 ef
   - Power off:   7e 07 04 00 00 00 02 01 ef
   - Solid RGB:   7e 07 05 03 RR GG BB 10 ef
   - Brightness:  7e 04 01 PCT 01 ff 02 01 ef   (PCT: 0..100, sent after RGB)
   - Effect mode: 7e 07 03 MODE 03 ff ff 00 ef  (MODE: 0x87..0x9c)
   - Mode speed:  7e 07 02 SPD ff ff ff 00 ef   (SPD: 0..100)

2. HappyLighting / QHM / Triones / LEDBlue (https://github.com/MikeCoder96/HappyLighting-py):
   - Service UUIDs:        0000ffd5-... (primary) or 0000ffe5-... (or vendor fallback)
   - Write Characteristic: 0000ffd9-... (primary), 0000ffe9-..., or vendor writable char
   - Power on:    cc 23 33
   - Power off:   cc 24 33
   - Solid RGB:   56 RR GG BB 00 f0 aa          (brightness encoded directly in RGB)
   - Effect mode: bb MODE SPEED 44
"""
import asyncio
from datetime import datetime
import logging
import math
import re
import sys
import threading
import time

LOGGER = logging.getLogger(__name__)

# --------------------------------------------------------- Protocol constants

BLE_PROTOCOLS = ('elk_bledob', 'happylighting')
VALID_COLOR_ORDERS = ('rgb', 'rbg', 'grb', 'gbr', 'brg', 'bgr')

# ELK-BLEDOB
SERVICE_UUID = '0000fff0-0000-1000-8000-00805f9b34fb'
WRITE_CHAR_UUID = '0000fff3-0000-1000-8000-00805f9b34fb'
NAME_PREFIXES = ('elk-bledob',)

EFFECT_MAP = {
    'three color jump': 0x87,
    'seven color jump': 0x88,
    'three color cross fade': 0x89,
    'seven color cross fade': 0x8A,
    'red fade': 0x8B,
    'green fade': 0x8C,
    'blue fade': 0x8D,
    'yellow fade': 0x8E,
    'cyan fade': 0x8F,
    'magenta fade': 0x90,
    'white fade': 0x91,
    'red green cross fade': 0x92,
    'red blue cross fade': 0x93,
    'green blue cross fade': 0x94,
    'seven color strobe flash': 0x95,
    'red strobe flash': 0x96,
    'green strobe flash': 0x97,
    'blue strobe flash': 0x98,
    'yellow strobe flash': 0x99,
    'cyan strobe flash': 0x9A,
    'magenta strobe flash': 0x9B,
    'white strobe flash': 0x9C,
}

_ELK_CMD_POWER_ON = bytes.fromhex('7e0704ff00010201ef')
_ELK_CMD_POWER_OFF = bytes.fromhex('7e07040000000201ef')

# HappyLighting / QHM / Triones
HAPPY_SERVICE_UUIDS = (
    '0000ffd5-0000-1000-8000-00805f9b34fb',
    '0000ffe5-0000-1000-8000-00805f9b34fb',
)
HAPPY_WRITE_CHAR_UUIDS = (
    '0000ffd9-0000-1000-8000-00805f9b34fb',
    '0000ffe9-0000-1000-8000-00805f9b34fb',
)
HAPPY_NAME_PREFIXES = (
    'qhm',
    'triones',
    'ledblue',
    'happylighting',
    'happy lighting',
    'brglight',
)
_HAPPY_CMD_POWER_ON = bytes((0xCC, 0x23, 0x33))
_HAPPY_CMD_POWER_OFF = bytes((0xCC, 0x24, 0x33))

# Tuning constants for live Light Show streaming over BLE
MIN_FRAME_INTERVAL_S = 0.05      # 20 Hz ceiling (~45 ms median in vendor captures)
HANDSHAKE_DELAY_S = 0.08         # > 45 ms BLE connection interval so init writes aren't dropped
BLACKOUT_DELAY_S = 0.06          # > 45 ms gap between RGB(0,0,0) and power-off
DELTA_THRESHOLD = 3              # skip RGB writes smaller than this (0..255)
IDLE_DISCONNECT_SECONDS = 30.0   # release exclusive BLE slot after inactivity
CONNECT_TIMEOUT_S = 8.0
DISCOVERY_FALLBACK_TIMEOUT_S = 5.0
MAX_RECONNECT_BACKOFF_S = 15.0
DISCOVERED_CACHE_MAX = 128
DISCOVERED_CACHE_TTL_S = 600.0

_MAC_RE = re.compile(r'^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$')
_UUID_RE = re.compile(
    r'^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
)

try:
    from bleak import BleakClient, BleakScanner
    from bleak.exc import BleakError
    BLEAK_AVAILABLE = True
except Exception:  # noqa: BLE001
    BleakClient = None
    BleakScanner = None
    BleakError = Exception
    BLEAK_AVAILABLE = False


# --------------------------------------------------------- Pure packet builders

def _clamp_byte(v):
    iv = int(round(v))
    return 0 if iv < 0 else (255 if iv > 255 else iv)


def normalize_ble_address(address):
    """Validate and normalize a BLE MAC address or macOS CoreBluetooth UUID."""
    if not isinstance(address, str):
        raise ValueError('Bluetooth address is required')
    raw = address.strip()
    if not raw or len(raw) > 64:
        raise ValueError('Invalid Bluetooth address')
    if _MAC_RE.match(raw):
        return raw.replace('-', ':').upper()
    if _UUID_RE.match(raw):
        return raw.upper()
    raise ValueError(
        'Bluetooth address must be a MAC (e.g. BE:32:1A:2B:3C:4D) or CoreBluetooth UUID'
    )


def reorder_rgb(r, g, b, order='rgb'):
    """Reorder (R, G, B) bytes for strips with swapped wire channels."""
    channels = {
        'r': _clamp_byte(r),
        'g': _clamp_byte(g),
        'b': _clamp_byte(b),
    }
    key = (order or 'rgb').strip().lower()
    if key not in VALID_COLOR_ORDERS:
        key = 'rgb'
    return (channels[key[0]], channels[key[1]], channels[key[2]])


# --- ELK-BLEDOB packet builders ---

def build_time_sync_packet(dt=None):
    """Build the 9-byte ELK-BLEDOB clock sync packet sent on initial connect."""
    now = dt or datetime.now()
    return bytes((
        0x7E, 0x06, 0x83,
        now.hour & 0xFF,
        now.minute & 0xFF,
        now.second & 0xFF,
        now.isoweekday() & 0xFF,  # Mon=1..Sun=7
        0x00, 0xEF,
    ))


def build_power_packet(on):
    """Build the 9-byte ELK-BLEDOB power on/off packet."""
    return _ELK_CMD_POWER_ON if on else _ELK_CMD_POWER_OFF


def build_rgb_packet(r, g, b, order='rgb'):
    """Build the 9-byte ELK-BLEDOB solid RGB color packet."""
    c0, c1, c2 = reorder_rgb(r, g, b, order=order)
    return bytes((0x7E, 0x07, 0x05, 0x03, c0, c1, c2, 0x10, 0xEF))


def build_brightness_packet(pct):
    """Build the 9-byte ELK-BLEDOB hardware brightness packet (0..100%)."""
    p = max(0, min(100, int(round(pct))))
    return bytes((0x7E, 0x04, 0x01, p, 0x01, 0xFF, 0x02, 0x01, 0xEF))


def build_effect_packet(effect):
    """Build the 9-byte ELK-BLEDOB built-in effect packet (0x87..0x9c or name)."""
    if isinstance(effect, str):
        code = EFFECT_MAP.get(effect.strip().lower())
        if code is None:
            raise ValueError(f'Unknown ELK-BLEDOB effect: {effect}')
    else:
        code = int(effect)
        if code < 0x87 or code > 0x9C:
            raise ValueError('Effect ID must be between 0x87 (135) and 0x9c (156)')
    return bytes((0x7E, 0x07, 0x03, code & 0xFF, 0x03, 0xFF, 0xFF, 0x00, 0xEF))


def build_effect_speed_packet(speed):
    """Build the 9-byte ELK-BLEDOB built-in effect speed packet (0..100)."""
    s = max(0, min(100, int(round(speed))))
    return bytes((0x7E, 0x07, 0x02, s, 0xFF, 0xFF, 0xFF, 0x00, 0xEF))


# --- HappyLighting / QHM / Triones packet builders ---

def build_happylighting_power_packet(on):
    """Build the 3-byte HappyLighting/Triones power on/off packet."""
    return _HAPPY_CMD_POWER_ON if on else _HAPPY_CMD_POWER_OFF


def build_happylighting_rgb_packet(r, g, b, order='rgb'):
    """Build the 7-byte HappyLighting/Triones RGB color packet (56 RR GG BB 00 f0 aa)."""
    c0, c1, c2 = reorder_rgb(r, g, b, order=order)
    return bytes((0x56, c0, c1, c2, 0x00, 0xF0, 0xAA))


def build_happylighting_mode_packet(mode_id, speed=1):
    """Build the 4-byte HappyLighting/Triones built-in effect packet (bb MODE SPEED 44)."""
    spd = max(1, min(255, int(round(speed))))
    return bytes((0xBB, int(mode_id) & 0xFF, spd & 0xFF, 0x44))


# --- Protocol dispatch helpers ---

def protocol_uses_hw_brightness(protocol):
    """Return True if the protocol has a dedicated hardware brightness register."""
    return (protocol or 'elk_bledob').strip().lower() == 'elk_bledob'


def build_protocol_power_packet(protocol, on):
    if (protocol or 'elk_bledob').strip().lower() == 'happylighting':
        return build_happylighting_power_packet(on)
    return build_power_packet(on)


def build_protocol_rgb_packet(protocol, r, g, b, order='rgb'):
    if (protocol or 'elk_bledob').strip().lower() == 'happylighting':
        return build_happylighting_rgb_packet(r, g, b, order=order)
    return build_rgb_packet(r, g, b, order=order)


def detect_ble_protocol(name, service_uuids=None):
    """Inspect a BLE advertisement and return (protocol, supported)."""
    clean_name = (name or '').strip().lower()
    norm_uuids = {str(u).strip().lower() for u in (service_uuids or ())}

    if any(clean_name.startswith(prefix) for prefix in NAME_PREFIXES):
        return ('elk_bledob', True)
    if any(clean_name.startswith(prefix) for prefix in HAPPY_NAME_PREFIXES):
        return ('happylighting', True)

    if SERVICE_UUID in norm_uuids or 'fff0' in norm_uuids or '0xfff0' in norm_uuids:
        return ('elk_bledob', True)
    if (
        any(u in norm_uuids for u in HAPPY_SERVICE_UUIDS)
        or 'ffd5' in norm_uuids or '0xffd5' in norm_uuids
        or 'ffe5' in norm_uuids or '0xffe5' in norm_uuids
    ):
        return ('happylighting', True)
    return ('', False)


def is_supported_advertisement(name, service_uuids=None, protocol=None):
    """Return True if a BLE advertisement matches supported strip controllers."""
    detected, supported = detect_ble_protocol(name, service_uuids)
    if not supported:
        return False
    if protocol:
        return detected == protocol.strip().lower()
    return True


def _resolve_write_characteristic(services, protocol):
    """Resolve the GATT write characteristic for ELK-BLEDOB or HappyLighting."""
    proto = (protocol or 'elk_bledob').strip().lower()
    if proto == 'elk_bledob':
        return services.get_characteristic(WRITE_CHAR_UUID)

    # HappyLighting / QHM / Triones: check known UUIDs first, then vendor fallback.
    for uuid_str in HAPPY_WRITE_CHAR_UUIDS:
        ch = services.get_characteristic(uuid_str)
        if ch is not None:
            return ch

    fallback_both = None
    fallback_wnr = None
    fallback_write = None
    for svc in services:
        svc_uuid = str(getattr(svc, 'uuid', '') or '').lower()
        # Skip standard GAP/GATT/Device Info services (0x1800..0x180f)
        if svc_uuid.startswith('0000180'):
            continue
        for ch in getattr(svc, 'characteristics', ()) or ():
            props = set(getattr(ch, 'properties', ()) or ())
            if 'write-without-response' in props and 'write' in props and fallback_both is None:
                fallback_both = ch
            elif 'write-without-response' in props and fallback_wnr is None:
                fallback_wnr = ch
            elif 'write' in props and fallback_write is None:
                fallback_write = ch
    return fallback_both or fallback_wnr or fallback_write


def _friendly_ble_error(exc, address=''):
    msg = str(exc or '').strip()
    low = msg.lower()
    if (
        isinstance(exc, FileNotFoundError)
        or getattr(exc, 'errno', None) == 2
        or 'no such file or directory' in low
    ):
        if sys.platform.startswith('linux'):
            return (
                'Linux D-Bus / BlueZ socket (/var/run/dbus/system_bus_socket) not found — '
                'ensure bluetooth.service is running on the host, and if using Docker mount '
                '/var/run/dbus:/var/run/dbus (see compose.yaml).'
            )
    if 'not found' in low or 'no device' in low or 'was not found' in low:
        return (
            f'Device {address or "BLE strip"} not found — check power/range '
            'and close the mobile LED app (LotusLamp X / HappyLighting).'
        )
    if 'powered off' in low or 'unauthorized' in low or 'permission' in low or ('bluetooth' in low and 'off' in low):
        return (
            'Bluetooth adapter is unavailable or permission was denied '
            '(check OS Bluetooth settings / terminal permissions).'
        )
    if 'dbus' in low or 'bluez' in low or 'org.bluez' in low:
        return (
            'Linux BlueZ/D-Bus error — ensure bluetoothd is running '
            '(and mounted into Docker if containerized).'
        )
    if isinstance(exc, asyncio.TimeoutError) or 'timeout' in low or 'timed out' in low:
        return (
            f'Timed out connecting to {address or "BLE strip"} — '
            'make sure no phone app is currently connected.'
        )
    return msg or type(exc).__name__


# --------------------------------------------------------- Async BLE transport

class _DeviceSession:
    """Persistent, rate-limited GATT writer for a single BLE RGB strip."""

    def __init__(self, transport, address, protocol='elk_bledob'):
        self.transport = transport
        self.address = address
        self.protocol = (protocol or 'elk_bledob').strip().lower()

        self._io_lock = asyncio.Lock()
        self._client = None
        self._write_char = None
        self._write_response = False

        # Pending latest-frame state (written from sync threads under state_lock)
        self._state_lock = threading.Lock()
        self._pending_rgb = None          # (r, g, b, color_order, brightness_pct, protocol)
        self._pending_blackout = False    # True -> send (0,0,0) + power_off
        self._pending_seq = 0

        # Worker runtime state (touched on asyncio loop)
        self._wake = None
        self._task = None
        self._powered_on = False
        self._hw_brightness_sent = None
        self._last_sent_rgb = None
        self._last_write_at = 0.0
        self._last_activity_at = time.monotonic()
        self._backoff_until = 0.0
        self._backoff_s = 2.0
        self._closed = False

        # Public status snapshot
        self.status = 'disconnected'
        self.last_error = None
        self.updated_at = time.time()

    def _set_status(self, state, error=None):
        self.status = state
        self.last_error = error
        self.updated_at = time.time()

    def _on_disconnected(self, _client):
        self._client = None
        self._write_char = None
        self._powered_on = False
        self._hw_brightness_sent = None
        self._last_sent_rgb = None
        if self.status != 'error':
            self._set_status('disconnected', None)

    def ensure_worker(self, loop):
        if self._wake is None:
            self._wake = asyncio.Event()
        if self._task is None or self._task.done():
            self._closed = False
            self._task = loop.create_task(self._worker_loop(), name=f'ble-light-{self.address}')

    def enqueue_rgb(self, r, g, b, color_order='rgb', brightness_pct=100, protocol=None):
        proto = (protocol or self.protocol or 'elk_bledob').strip().lower()
        pct = max(1, min(100, int(round(brightness_pct))))
        with self._state_lock:
            self._pending_rgb = (int(r), int(g), int(b), color_order or 'rgb', pct, proto)
            self._pending_blackout = False
            self._pending_seq += 1
        self._signal()

    def enqueue_blackout(self, power_off=True, color_order='rgb', protocol=None):
        proto = (protocol or self.protocol or 'elk_bledob').strip().lower()
        with self._state_lock:
            self._pending_rgb = (0, 0, 0, color_order or 'rgb', 100, proto)
            self._pending_blackout = bool(power_off)
            self._pending_seq += 1
        self._signal()

    def _signal(self):
        loop = self.transport._loop
        if loop and not loop.is_closed():
            def _wake_up():
                self.ensure_worker(loop)
                if self._wake is not None:
                    self._wake.set()
            loop.call_soon_threadsafe(_wake_up)

    async def _connect_locked(self, protocol=None):
        want_proto = (protocol or self.protocol or 'elk_bledob').strip().lower()
        if (
            self._client is not None
            and self._client.is_connected
            and self._write_char is not None
            and self.protocol == want_proto
        ):
            return

        if self._client is not None and self._client.is_connected and self.protocol != want_proto:
            await self._disconnect_locked(power_off=False)

        self.protocol = want_proto

        if not BLEAK_AVAILABLE:
            err = 'bleak is not installed on this server (run: pip install bleak)'
            self._set_status('error', err)
            raise RuntimeError(err)

        self._set_status('connecting', None)
        target = self.transport.get_cached_device(self.address) or self.address

        client = None
        last_exc = None
        for attempt in range(2):
            candidate = None
            try:
                candidate = BleakClient(
                    target,
                    disconnected_callback=self._on_disconnected,
                    timeout=CONNECT_TIMEOUT_S,
                )
                await candidate.connect()
                client = candidate
                break
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if candidate is not None:
                    try:
                        await candidate.disconnect()
                    except Exception:  # noqa: BLE001
                        pass
                client = None
                if attempt == 0:
                    try:
                        found = await BleakScanner.find_device_by_address(
                            self.address, timeout=DISCOVERY_FALLBACK_TIMEOUT_S,
                        )
                        if found is not None:
                            self.transport.cache_device(found)
                            target = found
                            continue
                    except Exception:  # noqa: BLE001
                        pass
                break

        if client is None or not client.is_connected:
            if client is not None:
                try:
                    await client.disconnect()
                except Exception:  # noqa: BLE001
                    pass
            msg = _friendly_ble_error(last_exc, self.address)
            self._set_status('error', msg)
            raise RuntimeError(msg)

        try:
            char = _resolve_write_characteristic(client.services, self.protocol)
        except Exception as exc:  # noqa: BLE001
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
            msg = _friendly_ble_error(exc, self.address)
            self._set_status('error', msg)
            raise RuntimeError(msg) from exc
        if char is None:
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
            expected = '0xfff3' if self.protocol == 'elk_bledob' else '0xffd9/0xffe9'
            msg = (
                f'Device {self.address} does not expose a compatible {self.protocol} '
                f'write characteristic ({expected}).'
            )
            self._set_status('error', msg)
            raise RuntimeError(msg)

        props = set(getattr(char, 'properties', ()) or ())
        self._write_response = ('write-without-response' not in props) and ('write' in props)
        self._client = client
        self._write_char = char
        self._powered_on = False
        self._hw_brightness_sent = None
        self._last_sent_rgb = None
        self._backoff_s = 2.0
        self._backoff_until = 0.0
        self._last_activity_at = time.monotonic()
        self._set_status('connected', None)

        # ELK-BLEDOB clock sync on connect (spaced past 45 ms BLE connection interval).
        if self.protocol == 'elk_bledob':
            try:
                await self._write_raw_locked(build_time_sync_packet())
                if HANDSHAKE_DELAY_S > 0:
                    await asyncio.sleep(HANDSHAKE_DELAY_S)
            except Exception:  # noqa: BLE001
                LOGGER.debug('ELK-BLEDOB %s: initial time sync skipped', self.address)

    async def _write_raw_locked(self, data):
        if self._client is None or not self._client.is_connected or self._write_char is None:
            raise RuntimeError('Not connected')
        await self._client.write_gatt_char(self._write_char, data, response=self._write_response)
        self._last_activity_at = time.monotonic()

    async def _ensure_powered_on_locked(self):
        if self._powered_on:
            return
        await self._write_raw_locked(build_protocol_power_packet(self.protocol, True))
        if HANDSHAKE_DELAY_S > 0:
            await asyncio.sleep(HANDSHAKE_DELAY_S)
        self._powered_on = True
        self._hw_brightness_sent = None

    async def _sync_brightness_locked(self, brightness_pct):
        if not protocol_uses_hw_brightness(self.protocol):
            self._hw_brightness_sent = 100
            return
        pct = max(1, min(100, int(round(brightness_pct))))
        if self._hw_brightness_sent == pct:
            return
        if HANDSHAKE_DELAY_S > 0:
            await asyncio.sleep(HANDSHAKE_DELAY_S)
        pkt = build_brightness_packet(pct)
        LOGGER.debug('BLE %s (%s): hardware brightness=%d%% (%s)', self.address, self.protocol, pct, pkt.hex())
        await self._write_raw_locked(pkt)
        self._hw_brightness_sent = pct

    async def _disconnect_locked(self, power_off=False):
        client = self._client
        if client is not None and client.is_connected:
            if power_off and self._write_char is not None:
                try:
                    await self._write_raw_locked(build_protocol_rgb_packet(self.protocol, 0, 0, 0))
                    if BLACKOUT_DELAY_S > 0:
                        await asyncio.sleep(BLACKOUT_DELAY_S)
                    await self._write_raw_locked(build_protocol_power_packet(self.protocol, False))
                except Exception:  # noqa: BLE001
                    pass
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
        self._client = None
        self._write_char = None
        self._powered_on = False
        self._hw_brightness_sent = None
        self._last_sent_rgb = None
        if self.status != 'error':
            self._set_status('disconnected', None)

    async def close(self, power_off=True):
        self._closed = True
        if self._wake is not None:
            self._wake.set()
        async with self._io_lock:
            await self._disconnect_locked(power_off=power_off)
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def run_test_sweep(self, protocol=None, color_order='rgb', brightness=0.85, duration=2.0):
        """Connect, run a smooth 15 Hz OKLCH rainbow sweep, then power off."""
        from utils.lightshow_hardware import oklch_to_rgb

        want_proto = (protocol or self.protocol or 'elk_bledob').strip().lower()
        self._backoff_until = 0.0
        self._backoff_s = 2.0
        br = max(0.05, min(1.0, float(brightness)))
        bri_pct = max(1, min(100, int(round(br * 100))))
        uses_hw_br = protocol_uses_hw_brightness(want_proto)
        rgb_scale = 1.0 if uses_hw_br else br

        async with self._io_lock:
            await self._connect_locked(protocol=want_proto)
            await self._ensure_powered_on_locked()
            # Brief Red -> Green -> Blue wire-order check so swapped BGR/GRB strips
            # are immediately obvious, followed by a smooth OKLCH rainbow sweep.
            cal_steps = ((255, 0, 0), (0, 255, 0), (0, 0, 255))
            for idx, (cr, cg, cb) in enumerate(cal_steps):
                await self._write_raw_locked(
                    build_protocol_rgb_packet(
                        want_proto, cr * rgb_scale, cg * rgb_scale, cb * rgb_scale, order=color_order,
                    )
                )
                if idx == 0 and uses_hw_br:
                    await self._sync_brightness_locked(bri_pct)
                await asyncio.sleep(0.32)

            rainbow_dur = max(0.8, duration - 0.96)
            steps = max(12, int(round(rainbow_dur * 15.0)))
            step_delay = rainbow_dur / float(steps)
            for i in range(steps):
                u = i / float(max(1, steps - 1))
                hue = (u * 360.0) % 360.0
                r, g, b = oklch_to_rgb(0.74, 0.26, hue)
                await self._write_raw_locked(
                    build_protocol_rgb_packet(
                        want_proto, r * rgb_scale, g * rgb_scale, b * rgb_scale, order=color_order,
                    )
                )
                await asyncio.sleep(step_delay)
            await self._write_raw_locked(build_protocol_rgb_packet(want_proto, 0, 0, 0, order=color_order))
            if BLACKOUT_DELAY_S > 0:
                await asyncio.sleep(BLACKOUT_DELAY_S)
            await self._write_raw_locked(build_protocol_power_packet(want_proto, False))
            self._powered_on = False
            self._hw_brightness_sent = None
            self._last_sent_rgb = (0, 0, 0)
            self._last_activity_at = time.monotonic()

    async def _worker_loop(self):
        handled_seq = 0
        while not self._closed:
            with self._state_lock:
                seq = self._pending_seq
                rgb_item = self._pending_rgb
                want_blackout = self._pending_blackout

            if seq == handled_seq or rgb_item is None:
                wait_s = IDLE_DISCONNECT_SECONDS
                if self._client is not None and self._client.is_connected:
                    elapsed_idle = time.monotonic() - self._last_activity_at
                    wait_s = max(0.5, IDLE_DISCONNECT_SECONDS - elapsed_idle)
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout=wait_s)
                except asyncio.TimeoutError:
                    idle_s = time.monotonic() - self._last_activity_at
                    if (
                        self._client is not None
                        and self._client.is_connected
                        and idle_s >= IDLE_DISCONNECT_SECONDS
                    ):
                        async with self._io_lock:
                            await self._disconnect_locked(power_off=False)
                    if (
                        idle_s >= IDLE_DISCONNECT_SECONDS
                        and not self.transport.is_active_address(self.address)
                    ):
                        with self._state_lock:
                            still_idle = (self._pending_seq == handled_seq)
                        if still_idle:
                            self._closed = True
                            self.transport._evict_session(self.address, self)
                            break
                continue

            r, g, b, order, bri_pct, proto = rgb_item
            now = time.monotonic()

            if (self._client is None or not self._client.is_connected) and now < self._backoff_until:
                handled_seq = seq
                if want_blackout:
                    continue
                await asyncio.sleep(min(0.25, self._backoff_until - now))
                continue

            if want_blackout and (self._client is None or not self._client.is_connected):
                handled_seq = seq
                continue

            hw_br_match = (not protocol_uses_hw_brightness(proto)) or (self._hw_brightness_sent == bri_pct)
            if (
                not want_blackout
                and self._powered_on
                and self.protocol == proto
                and hw_br_match
                and self._last_sent_rgb is not None
            ):
                lr, lg, lb = self._last_sent_rgb
                delta = max(abs(r - lr), abs(g - lg), abs(b - lb))
                is_zero_edge = (r == 0 and g == 0 and b == 0) and (lr != 0 or lg != 0 or lb != 0)
                if delta < DELTA_THRESHOLD and not is_zero_edge:
                    handled_seq = seq
                    continue

            since_write = now - self._last_write_at
            if not want_blackout and since_write < MIN_FRAME_INTERVAL_S:
                await asyncio.sleep(MIN_FRAME_INTERVAL_S - since_write)
                continue

            handled_seq = seq
            try:
                async with self._io_lock:
                    if want_blackout:
                        if self._client is not None and self._client.is_connected:
                            await self._write_raw_locked(build_protocol_rgb_packet(self.protocol, 0, 0, 0, order=order))
                            if BLACKOUT_DELAY_S > 0:
                                await asyncio.sleep(BLACKOUT_DELAY_S)
                            await self._write_raw_locked(build_protocol_power_packet(self.protocol, False))
                            self._powered_on = False
                            self._hw_brightness_sent = None
                            self._last_sent_rgb = (0, 0, 0)
                            self._last_write_at = time.monotonic()
                    else:
                        await self._connect_locked(protocol=proto)
                        await self._ensure_powered_on_locked()
                        await self._write_raw_locked(build_protocol_rgb_packet(self.protocol, r, g, b, order=order))
                        await self._sync_brightness_locked(bri_pct)
                        self._last_sent_rgb = (r, g, b)
                        self._last_write_at = time.monotonic()
            except Exception as exc:  # noqa: BLE001
                msg = _friendly_ble_error(exc, self.address)
                self._set_status('error', msg)
                self._backoff_until = time.monotonic() + self._backoff_s
                self._backoff_s = min(MAX_RECONNECT_BACKOFF_S, self._backoff_s * 2.0)
                LOGGER.warning('BLE %s (%s) write/connect failed: %s', self.address, proto, msg)
                async with self._io_lock:
                    await self._disconnect_locked(power_off=False)


class BleLightTransport:
    """Thread-safe manager for server-side BLE lighting strips (ELK-BLEDOB & HappyLighting)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._loop = None
        self._thread = None
        self._sessions = {}         # normalized_address -> _DeviceSession
        self._active_addresses = set()
        self._discovered_cache = {} # normalized_address -> (BLEDevice, monotonic_ts)

    @staticmethod
    def is_available():
        return BLEAK_AVAILABLE

    def _ensure_loop(self):
        with self._lock:
            if self._loop is not None and self._thread is not None and self._thread.is_alive():
                return self._loop
            ready = threading.Event()
            holder = {}

            def _runner():
                loop = asyncio.new_event_loop()
                asyncio.set_event_loop(loop)
                holder['loop'] = loop
                ready.set()
                loop.run_forever()

            t = threading.Thread(target=_runner, name='rainy-ble-transport', daemon=True)
            t.start()
            ready.wait(timeout=5.0)
            self._loop = holder.get('loop')
            self._thread = t
            return self._loop

    def _prune_discovered_cache_locked(self, now=None):
        if now is None:
            now = time.monotonic()
        expired = [k for k, (_dev, ts) in self._discovered_cache.items() if now - ts > DISCOVERED_CACHE_TTL_S]
        for k in expired:
            self._discovered_cache.pop(k, None)
        while len(self._discovered_cache) > DISCOVERED_CACHE_MAX:
            oldest = next(iter(self._discovered_cache))
            self._discovered_cache.pop(oldest, None)

    def cache_device(self, ble_device):
        addr = getattr(ble_device, 'address', None)
        if not addr:
            return
        try:
            key = normalize_ble_address(str(addr))
        except ValueError:
            key = str(addr).strip().upper()
        now = time.monotonic()
        with self._lock:
            self._discovered_cache.pop(key, None)
            self._discovered_cache[key] = (ble_device, now)
            self._prune_discovered_cache_locked(now)

    def get_cached_device(self, address):
        now = time.monotonic()
        with self._lock:
            entry = self._discovered_cache.get(address)
            if entry is None:
                return None
            dev, ts = entry
            if now - ts > DISCOVERED_CACHE_TTL_S:
                self._discovered_cache.pop(address, None)
                return None
            return dev

    def is_active_address(self, address):
        with self._lock:
            return address in self._active_addresses

    def _evict_session(self, address, sess):
        with self._lock:
            if self._sessions.get(address) is sess:
                del self._sessions[address]

    def _get_session(self, address, protocol='elk_bledob'):
        key = normalize_ble_address(address)
        with self._lock:
            sess = self._sessions.get(key)
            if sess is None:
                sess = _DeviceSession(self, key, protocol=protocol)
                self._sessions[key] = sess
            return sess

    def scan(self, timeout=5.0, include_all=False, protocol=None):
        """Scan for nearby ELK-BLEDOB and HappyLighting BLE devices."""
        if not BLEAK_AVAILABLE:
            raise RuntimeError(
                'Bluetooth support requires the bleak package on the server '
                '(pip install bleak).'
            )
        timeout = max(2.0, min(10.0, float(timeout)))
        want_proto = (protocol or '').strip().lower()
        if want_proto not in BLE_PROTOCOLS:
            want_proto = ''
        loop = self._ensure_loop()

        async def _do_scan():
            discovered = await BleakScanner.discover(timeout=timeout, return_adv=True)
            results = []
            for _key, pair in discovered.items():
                if isinstance(pair, tuple) and len(pair) == 2:
                    dev, adv = pair
                else:
                    dev, adv = pair, None
                raw_addr = str(getattr(dev, 'address', '') or '').strip()
                if not raw_addr:
                    continue
                try:
                    addr = normalize_ble_address(raw_addr)
                except ValueError:
                    continue
                local_name = (
                    (getattr(adv, 'local_name', None) if adv is not None else None)
                    or getattr(dev, 'name', None)
                    or ''
                ).strip()
                service_uuids = list(getattr(adv, 'service_uuids', None) or ()) if adv is not None else []
                rssi = getattr(adv, 'rssi', None) if adv is not None else getattr(dev, 'rssi', None)
                detected, supported = detect_ble_protocol(local_name, service_uuids)
                if not include_all and not supported:
                    continue
                if include_all and not supported and not local_name:
                    continue
                self.cache_device(dev)
                results.append({
                    'address': addr,
                    'name': local_name or addr,
                    'rssi': int(rssi) if isinstance(rssi, (int, float)) else None,
                    'supported': supported,
                    'suggested_protocol': detected or (want_proto or 'elk_bledob'),
                })
            results.sort(
                key=lambda item: (
                    0 if (want_proto and item['supported'] and item['suggested_protocol'] == want_proto) else (1 if item['supported'] else 2),
                    -(item['rssi'] if item['rssi'] is not None else -999),
                    item['name'].lower(),
                )
            )
            return results

        fut = asyncio.run_coroutine_threadsafe(_do_scan(), loop)
        try:
            return fut.result(timeout=timeout + 6.0)
        except Exception as exc:  # noqa: BLE001
            fut.cancel()
            raise RuntimeError(_friendly_ble_error(exc)) from exc

    def submit_rgb(self, address, r, g, b, color_order='rgb', brightness_pct=100, protocol='elk_bledob'):
        """Queue the latest RGB color frame for a strip (non-blocking)."""
        if not BLEAK_AVAILABLE:
            return
        self._ensure_loop()
        sess = self._get_session(address, protocol=protocol)
        sess.enqueue_rgb(
            r, g, b,
            color_order=color_order,
            brightness_pct=brightness_pct,
            protocol=protocol,
        )

    def submit_blackout(self, address, power_off=True, color_order='rgb', protocol='elk_bledob'):
        """Queue blackout / power-off for a strip (non-blocking)."""
        if not BLEAK_AVAILABLE:
            return
        try:
            key = normalize_ble_address(address)
        except ValueError:
            return
        with self._lock:
            sess = self._sessions.get(key)
        if sess is None:
            return
        sess.enqueue_blackout(power_off=power_off, color_order=color_order, protocol=protocol)

    def run_test_sweep(self, address, protocol='elk_bledob', color_order='rgb', brightness=0.85, duration=2.0):
        """Synchronously connect and run an OKLCH rainbow sweep on one strip."""
        if not BLEAK_AVAILABLE:
            raise RuntimeError(
                'Bluetooth support requires the bleak package on the server '
                '(pip install bleak).'
            )
        loop = self._ensure_loop()
        sess = self._get_session(address, protocol=protocol)
        fut = asyncio.run_coroutine_threadsafe(
            sess.run_test_sweep(
                protocol=protocol,
                color_order=color_order,
                brightness=brightness,
                duration=duration,
            ),
            loop,
        )
        try:
            fut.result(timeout=CONNECT_TIMEOUT_S + DISCOVERY_FALLBACK_TIMEOUT_S + duration + 4.0)
        except Exception as exc:  # noqa: BLE001
            fut.cancel()
            raise RuntimeError(_friendly_ble_error(exc, sess.address)) from exc
        finally:
            if not self.is_active_address(sess.address):
                self._evict_session(sess.address, sess)
                if loop and not loop.is_closed():
                    asyncio.run_coroutine_threadsafe(sess.close(power_off=False), loop)

    def sync_active_addresses(self, active_addresses):
        """Disconnect any BLE sessions for targets that were disabled or removed."""
        keep = set()
        for addr in active_addresses:
            try:
                keep.add(normalize_ble_address(addr))
            except ValueError:
                pass
        to_close = []
        with self._lock:
            self._active_addresses = keep
            for key in list(self._sessions.keys()):
                if key not in keep:
                    to_close.append(self._sessions.pop(key))
        loop = self._loop
        if not to_close or loop is None or loop.is_closed():
            return
        for sess in to_close:
            asyncio.run_coroutine_threadsafe(sess.close(power_off=True), loop)

    def get_status(self):
        """Return per-address BLE connection states for the Settings UI."""
        with self._lock:
            return {
                addr: {
                    'state': sess.status,
                    'last_error': sess.last_error,
                    'updated_at': sess.updated_at,
                }
                for addr, sess in self._sessions.items()
            }


# Backwards-compatible alias
ElkBledobTransport = BleLightTransport

_transport = BleLightTransport()


def get_ble_transport():
    return _transport


def get_elk_bledob_transport():
    return _transport
