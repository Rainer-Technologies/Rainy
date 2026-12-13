"""Physical lighting hardware output bridge with predictive Score lookahead.

Drives real lighting rigs directly from the Rainy server at 40 Hz:
  - WLED DDP (Distributed Display Protocol, UDP 4048) for addressable RGB strips
  - Art-Net 4 DMX512 (UDP 6454, OpOutput 0x5000) for stage DMX fixtures
  - sACN / ANSI E1.31 (UDP 5568) for networked DMX universes
  - UDP JSON telemetry (UDP 21324 default) for Hue/Home Assistant/OSC bridges
  - ELK-BLEDOB Bluetooth LE RGB strips via async GATT transport (<= 20 Hz)

Predictive lookahead:
  Because Rainy pre-analyses every song into a Score, each target's
  ``latency_ms`` (e.g. +45 ms for Wi-Fi LED strips, +70 ms for BLE strips, or
  -120 ms when audio plays over delayed Bluetooth speakers) is evaluated
  directly on the Score timeline at ``t_eval = t_media + latency_ms / 1000.0``
  — landing real-world light impacts dead on the beat.
"""
from bisect import bisect_right
import base64
import json
import math
import socket
import struct
import threading
import time
import uuid

_RAINY_CID = uuid.uuid5(uuid.NAMESPACE_DNS, 'rainy.lightshow.hardware.bridge').bytes
_DDP_MAX_LEDS_PER_PACKET = 480  # 1440 bytes RGB payload, safely under 1500 MTU
_FPS = 40.0
_IDLE_TIMEOUT = 4.0  # seconds without a playback sync beacon before soft blackout

# --------------------------------------------------------- OKLCH colour engine

_DEG2RAD = math.pi / 180.0
_RAD2DEG = 180.0 / math.pi

_FIFTHS = {
    'C': 0, 'G': 1, 'D': 2, 'A': 3, 'E': 4, 'B': 5,
    'F#': 6, 'C#': 7, 'G#': 8, 'D#': 9, 'A#': 10, 'F': 11,
}
_GENRE_TONE = {
    'edm': (270.0, 0.15, 1.0, 180.0),
    'pop': (320.0, 0.10, 0.95, 150.0),
    'rock': (18.0, 0.40, 0.95, 35.0),
    'hiphop': (285.0, 0.30, 0.9, 140.0),
    'latin': (335.0, 0.25, 1.0, 120.0),
    'chill': (200.0, 0.25, 0.6, 45.0),
    'orchestral': (42.0, 0.40, 0.75, 180.0),
}
_LABEL_TONE = {
    'intro': (0.4, 0.78, 0.59),
    'verse': (0.6, 0.92, 0.61),
    'build': (0.8, 0.96, 0.64),
    'chorus': (1.0, 1.00, 0.65),
    'drop': (1.0, 1.00, 0.67),
    'breakdown': (0.3, 0.80, 0.56),
    'outro': (0.4, 0.72, 0.57),
}


def _clamp(v, lo, hi):
    return lo if v < lo else (hi if v > hi else v)


def _lerp(a, b, t):
    return a + (b - a) * t


def _mix_hue(a, b, t):
    d = ((((b - a) % 360.0) + 540.0) % 360.0) - 180.0
    return a + d * t


def _srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _lin_to_srgb(c):
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055


def _cbrt(x):
    return -((-x) ** (1.0 / 3.0)) if x < 0 else (x ** (1.0 / 3.0))


def _hsl(h, s, l):
    h = (((h % 360.0) + 360.0) % 360.0) / 360.0
    s = _clamp(s, 0.0, 1.0)
    l = _clamp(l, 0.0, 1.0)
    q = l * (1.0 + s) if l < 0.5 else l + s - l * s
    p = 2.0 * l - q

    def f(t):
        t = t % 1.0
        if t < 1.0 / 6.0:
            return p + (q - p) * 6.0 * t
        if t < 0.5:
            return q
        if t < 2.0 / 3.0:
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0
        return p

    return (round(f(h + 1.0 / 3.0) * 255), round(f(h) * 255), round(f(h - 1.0 / 3.0) * 255))


def _oklab_to_lin(L, a, b):
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l = l_ * l_ * l_
    m = m_ * m_ * m_
    s = s_ * s_ * s_
    return (
        +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    )


def _in_gamut(lin):
    return (
        -1e-6 <= lin[0] <= 1.0 + 1e-6
        and -1e-6 <= lin[1] <= 1.0 + 1e-6
        and -1e-6 <= lin[2] <= 1.0 + 1e-6
    )


def oklch_to_rgb(L, C, H):
    L = _clamp(L, 0.0, 1.0)
    C = max(0.0, C)
    rad = (((H % 360.0) + 360.0) % 360.0) * _DEG2RAD
    ch, sh = math.cos(rad), math.sin(rad)
    lin = _oklab_to_lin(L, C * ch, C * sh)
    if not _in_gamut(lin):
        lo, hi = 0.0, C
        for _ in range(12):
            mid = 0.5 * (lo + hi)
            if _in_gamut(_oklab_to_lin(L, mid * ch, mid * sh)):
                lo = mid
            else:
                hi = mid
        lin = _oklab_to_lin(L, lo * ch, lo * sh)
    return (
        round(_lin_to_srgb(_clamp(lin[0], 0.0, 1.0)) * 255),
        round(_lin_to_srgb(_clamp(lin[1], 0.0, 1.0)) * 255),
        round(_lin_to_srgb(_clamp(lin[2], 0.0, 1.0)) * 255),
    )


def _wheel_to_oklch_hue(h):
    r, g, b = _hsl(h, 1.0, 0.5)
    rl, gl, bl = _srgb_to_lin(r / 255.0), _srgb_to_lin(g / 255.0), _srgb_to_lin(b / 255.0)
    l = _cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl)
    m = _cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl)
    s = _cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl)
    oa = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    ob = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    return (math.atan2(ob, oa) * _RAD2DEG) % 360.0


def palette_for(accent_hue=350.0, key=None, mode=None, label='verse', genre='pop',
                swap=False, palette_mode='key', cover_palette=None, pin_hue=None, hue_shift=0.0):
    pull, strength, sat, off = _GENRE_TONE.get(genre, _GENRE_TONE['pop'])
    off_mul, sat_mul, ok_l = _LABEL_TONE.get(label, _LABEL_TONE['verse'])
    s = sat * sat_mul
    o = off * off_mul
    chroma = 0.28 * s

    has_cover = isinstance(cover_palette, dict) and isinstance(cover_palette.get('primaryHue'), (int, float))
    if pin_hue is not None:
        ok_h = _wheel_to_oklch_hue(pin_hue)
        ok_b = ok_h + o
    else:
        h = float(accent_hue)
        if key in _FIFTHS:
            h = _mix_hue(h, _FIFTHS[key] * 30.0, 0.5)
        h = _mix_hue(h, 235.0, 0.18) if mode == 'minor' else _mix_hue(h, 30.0, 0.1)
        h = _mix_hue(h, pull, strength)
        music_ok = _wheel_to_oklch_hue(h) + float(hue_shift or 0.0)
        if palette_mode == 'cover' and has_cover:
            ok_h = float(cover_palette['primaryHue']) + (-8.0 if mode == 'minor' else 6.0)
            sec_h = cover_palette.get('secondaryHue')
            ok_b = _mix_hue(float(sec_h), ok_h + o, 0.25) if isinstance(sec_h, (int, float)) else ok_h + o
        elif palette_mode == 'hybrid' and has_cover:
            ok_h = _mix_hue(music_ok, float(cover_palette['primaryHue']), 0.62)
            sec_h = cover_palette.get('secondaryHue')
            ok_b = _mix_hue(ok_h + o, float(sec_h), 0.5) if isinstance(sec_h, (int, float)) else ok_h + o
        else:
            ok_h = music_ok
            ok_b = ok_h + o

    def _stage_oklch(L, C, H):
        rgb = oklch_to_rgb(L, C, H)
        mx = max(rgb[0], rgb[1], rgb[2])
        peak = 255.0 * _clamp(0.72 + (L - 0.56) * 2.4, 0.72, 0.98)
        if mx < 1 or mx >= peak:
            return rgb
        k = _lerp(1.0, peak / mx, 0.85)
        return (
            min(255, round(rgb[0] * k)),
            min(255, round(rgb[1] * k)),
            min(255, round(rgb[2] * k)),
        )

    a = _stage_oklch(ok_l, chroma, ok_h)
    b = _stage_oklch(ok_l, chroma, ok_b)
    if swap:
        a, b = b, a
    return {
        'a': a,
        'b': b,
        'c': _stage_oklch(_clamp(ok_l + 0.04, 0.0, 0.88), chroma * 0.88, ok_h - o * 0.5),
        'w': oklch_to_rgb(0.96, 0.03, ok_h),
        'deep': oklch_to_rgb(0.28, 0.09 * s, ok_h),
    }


def _mix_rgb(a, b, t):
    return (
        _lerp(a[0], b[0], t),
        _lerp(a[1], b[1], t),
        _lerp(a[2], b[2], t),
    )


# --------------------------------------------------------- Protocol encoders

def build_ddp_packets(rgb_bytes, seq=1, max_leds_per_packet=_DDP_MAX_LEDS_PER_PACKET):
    """Build 1+ WLED DDP v1 UDP packets (port 4048) for raw packed RGB bytes."""
    data = bytes(rgb_bytes)
    total = len(data)
    if total == 0:
        return []
    chunk_size = max(3, int(max_leds_per_packet) * 3)
    seq_n = ((int(seq) - 1) % 15) + 1  # DDP sequence numbers run 1..15
    packets = []
    offset = 0
    while offset < total:
        end = min(total, offset + chunk_size)
        is_last = end >= total
        flags = 0x41 if is_last else 0x40  # VER1 (0x40) | PUSH (0x01 on last packet)
        header = struct.pack('!BBBBIH', flags, seq_n, 0x01, 0x01, offset, end - offset)
        packets.append(header + data[offset:end])
        offset = end
    return packets


def build_artnet_packet(dmx_channels, universe=0, sequence=0):
    """Build an Art-Net 4 OpOutput / OpDmx UDP packet (port 6454)."""
    ch = bytearray(dmx_channels[:512])
    if len(ch) < 2:
        ch.extend(bytes(2 - len(ch)))
    elif len(ch) % 2 == 1:
        ch.append(0)
    # Header: 'Art-Net\0' (8), OpOutput 0x5000 LE (2), ProtVer 14 BE (2),
    # Sequence (1), Physical (1), Universe LE (2), Length BE (2)
    header = (
        b'Art-Net\x00'
        + struct.pack('<H', 0x5000)
        + struct.pack('>HBB', 14, int(sequence) & 0xFF, 0)
        + struct.pack('<H', int(universe) & 0x7FFF)
        + struct.pack('>H', len(ch))
    )
    return header + bytes(ch)


def build_sacn_packet(dmx_channels, universe=1, sequence=0, source_name='Rainy LightShow', cid=_RAINY_CID):
    """Build an ANSI E1.31 (sACN) DMX UDP packet (port 5568)."""
    ch = bytes(dmx_channels[:512])
    uni = max(1, min(63999, int(universe) or 1))
    prop_count = 1 + len(ch)  # start code 0x00 + channels

    # DMP Layer (10 bytes + prop_count)
    dmp_len = 10 + prop_count
    dmp = struct.pack('!HBBHHH', 0x7000 | dmp_len, 0x02, 0xA1, 0x0000, 0x0001, prop_count) + b'\x00' + ch

    # Framing Layer (77 bytes + dmp)
    framing_len = 77 + len(dmp)
    src_bytes = source_name.encode('utf-8')[:64].ljust(64, b'\x00')
    framing = struct.pack(
        '!HI64sBHBBH',
        0x7000 | framing_len,
        0x00000002,
        src_bytes,
        100,                  # priority
        0,                    # sync address
        int(sequence) & 0xFF,
        0,                    # options
        uni,
    ) + dmp

    # Root Layer (38 bytes + framing; length field starts at offset 16 -> 22 + len(framing))
    root_len = 22 + len(framing)
    root = struct.pack(
        '!HH12sHI16s',
        0x0010,
        0x0000,
        b'ASC-E1.17\x00\x00\x00',
        0x7000 | root_len,
        0x00000004,
        cid[:16].ljust(16, b'\x00'),
    ) + framing
    return root


def build_udp_json_packet(state, target):
    """Build a compact UTF-8 JSON telemetry datagram for smart-home/custom bridges."""
    payload = {
        'v': 1,
        't': round(float(state.get('t', 0.0)), 3),
        'zone': target.get('zone', 'all'),
        'section': state.get('section', 'verse'),
        'beatPhase': round(float(state.get('beatPhase', 0.0)), 3),
        'dim': round(float(state.get('dim', 0.0)), 3),
        'flash': round(float(state.get('flash', 0.0)), 3),
        'kick': round(float(state.get('kick', 0.0)), 3),
        'snare': round(float(state.get('snare', 0.0)), 3),
        'pan': round(float(state.get('pan', 0.5)), 3),
        'a': [int(round(v)) for v in state['a']],
        'b': [int(round(v)) for v in state['b']],
        'c': [int(round(v)) for v in state['c']],
        'w': [int(round(v)) for v in state['w']],
    }
    return json.dumps(payload, separators=(',', ':')).encode('utf-8')


# --------------------------------------------------------- Score evaluator

class ScoreSampler:
    """Lightweight Python evaluator for a Rainy Score (with predictive lookahead)."""

    def __init__(self, data):
        self.duration = float(data.get('duration') or 0.0)
        self.fps = float(data.get('fps') or 50.0)
        self.tempo = float(data.get('tempo') or 120.0)
        self.period = 60.0 / max(20.0, self.tempo)
        self.meter = max(2, int(data.get('meter') or 4))
        self.beats = [float(x) for x in (data.get('beats') or [])]
        self.downbeats = [float(x) for x in (data.get('downbeats') or [])]
        self.env = {}
        for k, v in (data.get('env') or {}).items():
            try:
                self.env[k] = base64.b64decode(v or '')
            except Exception:
                self.env[k] = b''
        self.onsets = {}
        raw_onsets = data.get('onsets') or {}
        for k in ('k', 's', 'h'):
            items = raw_onsets.get(k) or []
            self.onsets[k] = ([float(o[0]) for o in items], [float(o[1]) for o in items])
        self.sections = list(data.get('sections') or [{'t0': 0.0, 't1': self.duration, 'label': 'verse', 'energy': 0.5}])
        self._sec_t0 = [float(s.get('t0', 0.0)) for s in self.sections]
        self.events = sorted(list(data.get('events') or []), key=lambda e: float(e.get('t', 0.0)))
        self._ev_t = [float(e.get('t', 0.0)) for e in self.events]
        self.profile = data.get('profile') or {'genre': 'pop', 'intensity': 0.6}
        self.pin_hue = data.get('pinHue')
        self.palette_mode = data.get('paletteMode')

    def env_at(self, name, t, default=0.0):
        arr = self.env.get(name)
        if not arr:
            return default
        x = t * self.fps
        i = int(math.floor(x))
        if i < 0:
            return arr[0] / 255.0
        if i >= len(arr) - 1:
            return arr[-1] / 255.0
        f = x - i
        return (arr[i] + (arr[i + 1] - arr[i]) * f) / 255.0

    def beat_at(self, t):
        b = self.beats
        n = len(b)
        if n < 2:
            return t / self.period
        if t < b[0]:
            return (t - b[0]) / self.period
        if t >= b[-1]:
            return (n - 1) + (t - b[-1]) / self.period
        i = max(0, bisect_right(b, t) - 1)
        span = max(1e-4, b[i + 1] - b[i])
        return i + (t - b[i]) / span

    def bar_at(self, t):
        d = self.downbeats
        n = len(d)
        bar = self.period * self.meter
        if n < 2:
            return self.beat_at(t) / self.meter
        if t < d[0]:
            return (t - d[0]) / bar
        if t >= d[-1]:
            return (n - 1) + (t - d[-1]) / bar
        i = max(0, bisect_right(d, t) - 1)
        span = max(1e-4, d[i + 1] - d[i])
        return i + (t - d[i]) / span

    def hit_pulse(self, kind, t, tau):
        times, strengths = self.onsets.get(kind, ([], []))
        if not times:
            return 0.0
        idx = bisect_right(times, t) - 1
        best = 0.0
        while idx >= 0 and (t - times[idx]) < tau * 5.0:
            val = strengths[idx] * math.exp(-(t - times[idx]) / tau)
            if val > best:
                best = val
            idx -= 1
        return _clamp(best, 0.0, 1.0)

    def stop_depth(self, t):
        idx = bisect_right(self._ev_t, t) - 1
        for k in range(3):
            if idx - k < 0:
                break
            ev = self.events[idx - k]
            if ev.get('type') != 'stop':
                continue
            t0 = float(ev['t'])
            end = t0 + float(ev.get('dur') or 0.3)
            if t0 <= t < end:
                return _clamp(min((t - t0) / 0.04, (end - t) / 0.03), 0.0, 1.0)
        return 0.0

    def last_event_age(self, ev_type, t, horizon=1.2):
        idx = bisect_right(self._ev_t, t) - 1
        while idx >= 0 and (t - self._ev_t[idx]) <= horizon:
            if self.events[idx].get('type') == ev_type:
                return t - self._ev_t[idx]
            idx -= 1
        return None

    def sample(self, t, accent_hue=350.0, palette_mode='key', cover_palette=None,
               reduce_flashing=False, hue_shift=0.0):
        t = _clamp(t, 0.0, self.duration) if self.duration > 0 else max(0.0, t)
        sec_idx = max(0, bisect_right(self._sec_t0, t) - 1)
        sec = self.sections[min(sec_idx, len(self.sections) - 1)]
        beat = self.beat_at(t)
        bar = self.bar_at(t)
        sec_bar = max(0, int(math.floor(bar - self.bar_at(float(sec.get('t0', 0.0))) + 0.02)))
        phrase = sec_bar // 8

        eff_mode = self.palette_mode or palette_mode or 'key'
        pin = sec.get('pinHue') if sec.get('pinHue') is not None else self.pin_hue
        pal = palette_for(
            accent_hue=accent_hue,
            key=sec.get('key'),
            mode=sec.get('mode'),
            label=sec.get('label', 'verse'),
            genre=self.profile.get('genre', 'pop'),
            swap=(phrase & 1) == 1,
            palette_mode=eff_mode,
            cover_palette=cover_palette,
            pin_hue=pin,
            hue_shift=hue_shift,
        )

        kick = self.hit_pulse('k', t, 0.13)
        snare = self.hit_pulse('s', t, 0.15)
        hat = self.hit_pulse('h', t, 0.07)
        rms = self.env_at('rms', t, 0.4)
        sub = self.env_at('sub', t, 0.3)
        pan = self.env_at('pan', t, 0.5)
        stop = self.stop_depth(t)
        dim = 1.0 - 0.96 * stop

        drop_age = self.last_event_age('drop', t, 0.6)
        impact_age = self.last_event_age('impact', t, 0.4)
        flash = 0.0
        if drop_age is not None:
            flash = max(flash, math.exp(-drop_age / 0.11))
        if impact_age is not None:
            flash = max(flash, 0.6 * math.exp(-impact_age / 0.09))
        if sec.get('label') == 'drop' and snare > 0.65:
            flash = max(flash, 0.45 * snare)
        if reduce_flashing:
            flash = min(flash * 0.22, 0.18)

        return {
            't': t,
            'section': sec.get('label', 'verse'),
            'sectionIdx': min(sec_idx, len(self.sections) - 1),
            'beat': beat,
            'bar': bar,
            'beatPhase': beat - math.floor(beat),
            'rms': rms,
            'sub': sub,
            'pan': pan,
            'kick': kick,
            'snare': snare,
            'hat': hat,
            'dim': dim,
            'flash': _clamp(flash, 0.0, 1.0),
            'a': pal['a'],
            'b': pal['b'],
            'c': pal['c'],
            'w': pal['w'],
            'deep': pal['deep'],
        }


# --------------------------------------------------------- Fixture renderers

def _zone_gain(zone, pan):
    bias = (pan - 0.5) * 2.0  # -1 left .. +1 right
    if zone == 'left':
        return _clamp(1.0 - 0.5 * bias, 0.35, 1.4)
    if zone == 'right':
        return _clamp(1.0 + 0.5 * bias, 0.35, 1.4)
    return 1.0


def render_led_strip(state, led_count, zone='all', brightness=0.85):
    """Render packed RGB bytes (len = led_count * 3) for addressable LED strips."""
    n = max(1, min(1024, int(led_count)))
    buf = bytearray(n * 3)
    dim = _clamp(float(state.get('dim', 1.0)) * float(brightness), 0.0, 1.0)
    if dim <= 1e-4:
        return bytes(buf)

    a = state['a']
    b = state['b']
    c = state['c']
    w = state['w']
    kick = float(state.get('kick', 0.0))
    snare = float(state.get('snare', 0.0))
    rms = float(state.get('rms', 0.4))
    flash = float(state.get('flash', 0.0))
    beat = float(state.get('beat', 0.0))
    pan = float(state.get('pan', 0.5))
    pan_bias = (pan - 0.5) * 2.0
    section = state.get('section', 'verse')

    if zone == 'strobe':
        lvl = _clamp((flash + 0.4 * snare) * dim, 0.0, 1.0)
        r, g, bl = int(w[0] * lvl), int(w[1] * lvl), int(w[2] * lvl)
        for i in range(n):
            o = i * 3
            buf[o] = r
            buf[o + 1] = g
            buf[o + 2] = bl
        return bytes(buf)

    if zone == 'wash':
        base = _mix_rgb(a, b, 0.5 + 0.4 * math.sin(beat * 0.5))
        base = _mix_rgb(base, w, flash * 0.85)
        lvl = _clamp((0.28 + 0.45 * rms + 0.35 * kick) * dim * _zone_gain(zone, pan), 0.0, 1.0)
        r, g, bl = int(base[0] * lvl), int(base[1] * lvl), int(base[2] * lvl)
        for i in range(n):
            o = i * 3
            buf[o] = r
            buf[o + 1] = g
            buf[o + 2] = bl
        return bytes(buf)

    # Full addressable pattern: stereo-weighted comet/center-VU/chase.
    head = (beat * (2.0 if section in ('drop', 'chorus', 'build') else 1.0)) % max(1, n)
    center = (n - 1) * 0.5
    inv_half = 1.0 / max(1.0, center)
    z_gain = _zone_gain(zone, pan)

    for i in range(n):
        u = i / max(1, n - 1)  # 0 (left) .. 1 (right)
        dist_center = abs(i - center) * inv_half
        if section in ('drop', 'build'):
            tail = ((head - i) % n) / max(1.0, n)
            cell = max(math.exp(-tail * 7.5), (1.0 - dist_center) * (0.3 + 0.7 * kick))
        elif section in ('intro', 'outro', 'breakdown'):
            cell = 0.25 + 0.35 * (0.5 + 0.5 * math.sin(beat * 0.7 + u * 6.28318)) * (0.5 + 0.5 * rms)
        else:
            vu = 1.0 if dist_center <= (0.2 + 0.8 * max(rms, kick)) else 0.14
            wave = 0.5 + 0.5 * math.sin(beat * 3.14159 - dist_center * 4.0)
            cell = max(vu * (0.45 + 0.55 * kick), 0.22 * wave)

        # Stereo pan weighting across strip length when zone == 'all' or 'pixels'
        pan_mul = _clamp(1.0 + (u * 2.0 - 1.0) * 0.38 * pan_bias, 0.55, 1.35) if zone in ('all', 'pixels') else z_gain
        col = _mix_rgb(a, b, u)
        if snare > 0.45 and dist_center > 0.65:
            col = _mix_rgb(col, c, snare * 0.6)
        if flash > 0.05:
            col = _mix_rgb(col, w, flash * 0.9)

        lvl = _clamp(cell * pan_mul * dim, 0.0, 1.0)
        o = i * 3
        buf[o] = int(_clamp(col[0] * lvl, 0.0, 255.0))
        buf[o + 1] = int(_clamp(col[1] * lvl, 0.0, 255.0))
        buf[o + 2] = int(_clamp(col[2] * lvl, 0.0, 255.0))
    return bytes(buf)


def render_dmx_frame(state, target):
    """Render a DMX512 channel frame (up to 512 bytes) for the given target profile."""
    dmx = bytearray(512)
    start = max(1, min(512, int(target.get('dmx_start') or 1))) - 1  # 0-based
    mode = target.get('dmx_mode') or 'rgb'
    zone = target.get('zone') or 'all'
    br = float(target.get('brightness') if target.get('brightness') is not None else 0.85)
    dim = _clamp(float(state.get('dim', 1.0)) * br, 0.0, 1.0)
    pan = float(state.get('pan', 0.5))
    kick = float(state.get('kick', 0.0))
    rms = float(state.get('rms', 0.4))
    flash = float(state.get('flash', 0.0))
    gain = _clamp((0.3 + 0.4 * rms + 0.35 * kick) * dim * _zone_gain(zone, pan), 0.0, 1.0)

    def _put(offset, vals):
        for idx, v in enumerate(vals):
            pos = start + offset + idx
            if 0 <= pos < 512:
                dmx[pos] = int(_clamp(round(v), 0, 255))

    a, b, c, w = state['a'], state['b'], state['c'], state['w']
    col = _mix_rgb(a, w, flash * 0.85)

    if mode == 'rgb':
        _put(0, (col[0] * gain, col[1] * gain, col[2] * gain))
        end = min(512, start + 3)
    elif mode == 'rgbw':
        white_ch = _clamp((flash * 0.9 + kick * 0.25) * dim, 0.0, 1.0) * 255.0
        _put(0, (a[0] * gain, a[1] * gain, a[2] * gain, white_ch))
        end = min(512, start + 4)
    elif mode == 'dim_rgb_strobe':
        strobe_ch = int(_clamp(flash * 255.0, 0.0, 255.0)) if flash > 0.25 else 0
        _put(0, (gain * 255.0, col[0], col[1], col[2], strobe_ch))
        end = min(512, start + 5)
    elif mode == 'wash_4zone':
        bias = (pan - 0.5) * 2.0
        g_l = _clamp((0.3 + 0.5 * rms + 0.3 * kick) * dim * _clamp(1.0 - 0.45 * bias, 0.4, 1.4), 0.0, 1.0)
        g_r = _clamp((0.3 + 0.5 * rms + 0.3 * kick) * dim * _clamp(1.0 + 0.45 * bias, 0.4, 1.4), 0.0, 1.0)
        g_c = _clamp((0.25 + 0.75 * kick) * dim, 0.0, 1.0)
        c1 = _mix_rgb(a, w, flash * 0.8)
        c2 = _mix_rgb(b, w, flash * 0.8)
        c3 = _mix_rgb(c, w, flash * 0.8)
        _put(0, (c1[0] * g_l, c1[1] * g_l, c1[2] * g_l))
        _put(3, (c2[0] * g_c, c2[1] * g_c, c2[2] * g_c))
        _put(6, (c3[0] * g_c, c3[1] * g_c, c3[2] * g_c))
        _put(9, (c1[0] * g_r, c1[1] * g_r, c1[2] * g_r))
        end = min(512, start + 12)
    else:
        _put(0, (col[0] * gain, col[1] * gain, col[2] * gain))
        end = min(512, start + 3)

    return bytes(dmx[:max(2, end)])


def render_solid_rgb(state, zone='all', brightness=0.85):
    """Render a single uniform (R, G, B) triple for non-addressable RGB strips (e.g. ELK-BLEDOB)."""
    dim = _clamp(float(state.get('dim', 1.0)) * float(brightness), 0.0, 1.0)
    if dim <= 1e-4:
        return (0, 0, 0)

    a = state['a']
    b = state['b']
    c = state['c']
    w = state['w']
    kick = float(state.get('kick', 0.0))
    snare = float(state.get('snare', 0.0))
    rms = float(state.get('rms', 0.4))
    flash = float(state.get('flash', 0.0))
    beat = float(state.get('beat', 0.0))
    pan = float(state.get('pan', 0.5))

    if zone == 'strobe':
        lvl = _clamp((flash + 0.4 * snare) * dim, 0.0, 1.0)
        return (
            int(_clamp(round(w[0] * lvl), 0, 255)),
            int(_clamp(round(w[1] * lvl), 0, 255)),
            int(_clamp(round(w[2] * lvl), 0, 255)),
        )

    if zone == 'wash':
        # Stay anchored to the on-screen primary colour `a` with subtle shimmer toward `c`.
        col = _mix_rgb(a, c, 0.10 + 0.10 * math.sin(beat * 0.5))
        lvl = _clamp((0.28 + 0.45 * rms + 0.35 * kick) * dim * _zone_gain(zone, pan), 0.0, 1.0)
    elif zone == 'left':
        col = _mix_rgb(a, c, snare * 0.25)
        lvl = _clamp((0.28 + 0.42 * rms + 0.40 * kick) * dim * _zone_gain(zone, pan), 0.0, 1.0)
    elif zone == 'right':
        # Keep right stereo cohesive with the primary stage colour `a` (gentle accent toward `c`, not opposite-hue `b`).
        col = _mix_rgb(a, c, 0.22 + snare * 0.25)
        lvl = _clamp((0.28 + 0.42 * rms + 0.40 * kick) * dim * _zone_gain(zone, pan), 0.0, 1.0)
    else:
        # Match the hero stage colour `a` with subtle musical modulation toward `c`.
        col = _mix_rgb(a, c, 0.08 + 0.12 * (0.5 + 0.5 * math.sin(beat * 0.75)))
        if snare > 0.45:
            col = _mix_rgb(col, c, snare * 0.30)
        lvl = _clamp((0.26 + 0.40 * rms + 0.42 * kick) * dim, 0.0, 1.0)

    if flash > 0.05:
        col = _mix_rgb(col, w, flash * 0.88)
        lvl = max(lvl, _clamp(flash * dim, 0.0, 1.0))

    return (
        int(_clamp(round(col[0] * lvl), 0, 255)),
        int(_clamp(round(col[1] * lvl), 0, 255)),
        int(_clamp(round(col[2] * lvl), 0, 255)),
    )


# --------------------------------------------------------- Bridge runtime

class HardwareBridgeManager:
    """Thread-safe 40 Hz LAN lighting broadcaster driven by playback sync beacons."""

    def __init__(self):
        self._lock = threading.Lock()
        self._targets = []
        self._targets_loaded_at = 0.0
        self._sock = None
        self._thread = None
        self._wake = threading.Event()
        self._test_pulse_sem = threading.BoundedSemaphore(4)
        self._seq = 0

        # Current playback anchor
        self._song_id = 0
        self._playing = False
        self._anchor_t = 0.0
        self._anchor_wall = 0.0
        self._rate = 1.0
        self._offset = 0.0
        self._accent_hue = 350.0
        self._palette_mode = 'key'
        self._cover_palette = None
        self._hue_shift = 0.0
        self._screen_palette = None
        self._screen_section_idx = -1
        self._reduce_flashing = False
        self._live_state = None
        self._last_beacon = 0.0

        # Cached ScoreSampler for current song
        self._sampler_song_id = 0
        self._sampler = None

    def invalidate_targets(self):
        with self._lock:
            self._targets_loaded_at = 0.0
        self._reconcile_ble_targets()

    def _reconcile_ble_targets(self):
        try:
            from models.lightshow_hardware import LightshowHardwareModel
            from utils.ble_lights import BLE_PROTOCOLS, get_ble_transport
            from utils.companion_bridge import get_companion_bridge_hub

            targets = LightshowHardwareModel.list_enabled_targets()
            local_ble = [
                t['host'] for t in targets
                if t.get('protocol') in BLE_PROTOCOLS and not (t.get('bridge_id') or '').strip()
            ]
            get_ble_transport().sync_active_addresses(local_ble)
            get_companion_bridge_hub().sync_active_targets([
                t for t in targets if t.get('protocol') in BLE_PROTOCOLS
            ])
        except Exception:
            pass

    def get_ble_status(self):
        from utils.ble_lights import get_ble_transport
        from utils.companion_bridge import get_companion_bridge_hub

        transport = get_ble_transport()
        return {
            'available': transport.is_available(),
            'devices': transport.get_status(),
            'bridges': get_companion_bridge_hub().list_bridges(),
        }

    def scan_ble_devices(self, timeout=5.0, include_all=False, protocol='', bridge_id=''):
        bid = (bridge_id or '').strip()
        if bid:
            from utils.companion_bridge import get_companion_bridge_hub
            return get_companion_bridge_hub().request_scan(
                bid, timeout=timeout, include_all=include_all, protocol=protocol,
            )
        from utils.ble_lights import get_ble_transport
        return get_ble_transport().scan(timeout=timeout, include_all=include_all, protocol=protocol)

    def invalidate_song(self, song_id=0):
        with self._lock:
            if not song_id or self._sampler_song_id == song_id:
                self._sampler_song_id = 0
                self._sampler = None

    def _refresh_targets(self, force=False):
        now = time.monotonic()
        if not force and (now - self._targets_loaded_at) < 5.0:
            return self._targets
        try:
            from models.lightshow_hardware import LightshowHardwareModel
            targets = LightshowHardwareModel.list_enabled_targets()
        except Exception:
            targets = []
        with self._lock:
            self._targets = targets
            self._targets_loaded_at = now
            return targets

    def _get_socket(self):
        with self._lock:
            if self._sock is None:
                sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                sock.setblocking(False)
                self._sock = sock
            return self._sock

    def _load_sampler(self, song_id):
        if not song_id:
            return None
        with self._lock:
            if self._sampler_song_id == song_id:
                return self._sampler
        try:
            from models.lightshow_job import LightshowJobModel
            from utils.lightshow_overrides import apply_overrides
            stored = LightshowJobModel.get_score(song_id)
            if not stored:
                sampler = None
            else:
                overrides = LightshowJobModel.get_overrides(song_id)
                data = apply_overrides(stored[1], overrides) if overrides else stored[1]
                sampler = ScoreSampler(data)
        except Exception:
            sampler = None
        with self._lock:
            self._sampler_song_id = song_id
            self._sampler = sampler
        return sampler

    def sync_state(self, payload):
        """Accept a playback sync beacon from a Web/Mobile client."""
        targets = self._refresh_targets()
        if not targets:
            return False

        now = time.monotonic()
        song_id = int(payload.get('songId') or 0)
        playing = bool(payload.get('playing'))
        with self._lock:
            self._song_id = song_id
            self._playing = playing
            self._anchor_t = float(payload.get('t') or 0.0)
            self._anchor_wall = now
            self._rate = max(0.25, min(4.0, float(payload.get('rate') or 1.0)))
            self._offset = max(-0.5, min(0.5, float(payload.get('offset') or 0.0)))
            self._accent_hue = float(payload.get('accentHue') if payload.get('accentHue') is not None else 350.0)
            self._palette_mode = str(payload.get('paletteMode') or 'key')
            cp = payload.get('coverPalette')
            self._cover_palette = cp if isinstance(cp, dict) else None
            self._hue_shift = float(payload.get('hueShift') or 0.0)
            sp = payload.get('palette')
            if isinstance(sp, dict) and all(isinstance(sp.get(k), (list, tuple)) and len(sp[k]) >= 3 for k in ('a', 'b', 'c', 'w')):
                self._screen_palette = {
                    'a': tuple(float(v) for v in sp['a'][:3]),
                    'b': tuple(float(v) for v in sp['b'][:3]),
                    'c': tuple(float(v) for v in sp['c'][:3]),
                    'w': tuple(float(v) for v in sp['w'][:3]),
                    'deep': tuple(float(v) for v in (sp.get('deep') or (10, 10, 10))[:3]),
                }
            else:
                self._screen_palette = None
            sec_idx_raw = payload.get('sectionIdx')
            self._screen_section_idx = int(sec_idx_raw) if isinstance(sec_idx_raw, (int, float)) else -1
            self._reduce_flashing = bool(payload.get('reduceFlashing'))
            live = payload.get('live')
            self._live_state = live if isinstance(live, dict) else None
            self._last_beacon = now

            if playing and (self._thread is None or not self._thread.is_alive()):
                self._thread = threading.Thread(
                    target=self._loop, name='rainy-lightshow-hw', daemon=True,
                )
                self._thread.start()

        if not playing:
            self._send_blackout(targets)
        else:
            self._wake.set()
        return True

    def _emit_to_target(self, target, state, seq):
        from utils.ble_lights import BLE_PROTOCOLS, get_ble_transport, protocol_uses_hw_brightness

        proto = target['protocol']
        host = target['host']
        if proto in BLE_PROTOCOLS:
            try:
                bri_cap = float(target.get('brightness') if target.get('brightness') is not None else 0.85)
                bri_pct = max(1, min(100, int(round(bri_cap * 100.0))))
                uses_hw_br = protocol_uses_hw_brightness(proto)
                r, g, b = render_solid_rgb(
                    state,
                    zone=target.get('zone', 'all'),
                    brightness=1.0 if uses_hw_br else bri_cap,
                )
                bid = (target.get('bridge_id') or '').strip()
                if bid:
                    from utils.companion_bridge import get_companion_bridge_hub
                    get_companion_bridge_hub().submit_rgb(
                        bid, host, proto, r, g, b,
                        color_order=target.get('color_order', 'rgb'),
                        brightness_pct=bri_pct,
                    )
                else:
                    get_ble_transport().submit_rgb(
                        host, r, g, b,
                        color_order=target.get('color_order', 'rgb'),
                        brightness_pct=bri_pct,
                        protocol=proto,
                    )
            except Exception:
                pass
            return

        port = int(target['port'])
        sock = self._get_socket()
        try:
            if proto == 'wled_ddp':
                rgb = render_led_strip(state, target['led_count'], target['zone'], target['brightness'])
                for pkt in build_ddp_packets(rgb, seq=seq):
                    sock.sendto(pkt, (host, port))
            elif proto == 'artnet':
                dmx = render_dmx_frame(state, target)
                sock.sendto(build_artnet_packet(dmx, universe=target['universe'], sequence=seq), (host, port))
            elif proto == 'sacn':
                dmx = render_dmx_frame(state, target)
                sock.sendto(build_sacn_packet(dmx, universe=max(1, target['universe'] or 1), sequence=seq), (host, port))
            elif proto == 'udp_json':
                sock.sendto(build_udp_json_packet(state, target), (host, port))
        except OSError:
            pass  # unreachable LAN device must never crash playback or server

    def _send_blackout(self, targets):
        self._seq = (self._seq + 1) & 0xFF
        black = {
            't': 0.0, 'section': 'outro', 'beat': 0.0, 'bar': 0.0, 'beatPhase': 0.0,
            'rms': 0.0, 'sub': 0.0, 'pan': 0.5, 'kick': 0.0, 'snare': 0.0, 'hat': 0.0,
            'dim': 0.0, 'flash': 0.0,
            'a': (0, 0, 0), 'b': (0, 0, 0), 'c': (0, 0, 0), 'w': (0, 0, 0), 'deep': (0, 0, 0),
        }
        from utils.ble_lights import BLE_PROTOCOLS, get_ble_transport
        for target in targets:
            proto = target.get('protocol')
            if proto in BLE_PROTOCOLS:
                try:
                    bid = (target.get('bridge_id') or '').strip()
                    if bid:
                        from utils.companion_bridge import get_companion_bridge_hub
                        get_companion_bridge_hub().submit_blackout(
                            bid,
                            target['host'],
                            proto,
                            color_order=target.get('color_order', 'rgb'),
                            power_off=True,
                        )
                    else:
                        get_ble_transport().submit_blackout(
                            target['host'],
                            power_off=True,
                            color_order=target.get('color_order', 'rgb'),
                            protocol=proto,
                        )
                except Exception:
                    pass
            else:
                self._emit_to_target(target, black, self._seq)

    def send_test_pulse(self, target):
        """Run a short OKLCH rainbow sweep on one target (blocking connect for BLE)."""
        from utils.ble_lights import BLE_PROTOCOLS, get_ble_transport

        proto = target.get('protocol')
        if proto in BLE_PROTOCOLS:
            bid = (target.get('bridge_id') or '').strip()
            if bid:
                from utils.companion_bridge import get_companion_bridge_hub
                get_companion_bridge_hub().request_test(
                    bid,
                    target['host'],
                    proto,
                    color_order=target.get('color_order', 'rgb'),
                    brightness=target.get('brightness', 0.85),
                    duration=2.0,
                )
            else:
                get_ble_transport().run_test_sweep(
                    target['host'],
                    protocol=proto,
                    color_order=target.get('color_order', 'rgb'),
                    brightness=target.get('brightness', 0.85),
                    duration=2.0,
                )
            return

        if not self._test_pulse_sem.acquire(blocking=False):
            return

        def _runner():
            try:
                steps = 30
                for i in range(steps):
                    u = i / float(steps - 1)
                    h = (u * 360.0) % 360.0
                    a = oklch_to_rgb(0.74, 0.24, h)
                    b = oklch_to_rgb(0.74, 0.24, (h + 120.0) % 360.0)
                    c = oklch_to_rgb(0.76, 0.22, (h + 240.0) % 360.0)
                    w = (255, 255, 255)
                    dim = math.sin(u * math.pi)
                    state = {
                        't': u, 'section': 'drop', 'beat': u * 4.0, 'bar': u, 'beatPhase': (u * 4.0) % 1.0,
                        'rms': 0.9, 'sub': 0.8, 'pan': 0.5 + 0.45 * math.sin(u * math.tau),
                        'kick': 0.8 * dim, 'snare': 0.0, 'hat': 0.0, 'dim': dim, 'flash': 0.0,
                        'a': a, 'b': b, 'c': c, 'w': w, 'deep': (10, 10, 10),
                    }
                    self._seq = (self._seq + 1) & 0xFF
                    self._emit_to_target(target, state, self._seq)
                    time.sleep(1.0 / 30.0)
                self._send_blackout([target])
            finally:
                self._test_pulse_sem.release()

        try:
            threading.Thread(target=_runner, name='rainy-lightshow-hw-test', daemon=True).start()
        except Exception:
            self._test_pulse_sem.release()
            raise

    def _loop(self):
        interval = 1.0 / _FPS
        while True:
            t_start = time.monotonic()
            targets = self._refresh_targets()
            with self._lock:
                playing = self._playing
                stale = (t_start - self._last_beacon) > _IDLE_TIMEOUT
                song_id = self._song_id
                anchor_t = self._anchor_t
                anchor_wall = self._anchor_wall
                rate = self._rate
                offset = self._offset
                accent = self._accent_hue
                pal_mode = self._palette_mode
                cover = self._cover_palette
                hue_shift = self._hue_shift
                screen_pal = self._screen_palette
                screen_sec = self._screen_section_idx
                reduce_fl = self._reduce_flashing
                live = self._live_state

            if not targets or not playing or stale:
                if stale and playing:
                    with self._lock:
                        self._playing = False
                    if targets:
                        self._send_blackout(targets)
                self._wake.wait(timeout=1.0)
                self._wake.clear()
                with self._lock:
                    if not self._playing:
                        self._sampler_song_id = 0
                        self._sampler = None
                        return
                continue

            sampler = self._load_sampler(song_id)
            t_media = anchor_t + (t_start - anchor_wall) * rate + offset
            self._seq = (self._seq + 1) & 0xFF
            seq = self._seq

            for target in targets:
                lat_sec = float(target.get('latency_ms') or 0) / 1000.0
                if sampler is not None:
                    state = sampler.sample(
                        t_media + lat_sec,
                        accent_hue=accent,
                        palette_mode=pal_mode,
                        cover_palette=cover,
                        reduce_flashing=reduce_fl,
                        hue_shift=hue_shift,
                    )
                    # Mirror the browser's exact blended on-screen palette whenever
                    # lookahead stays inside the same section (preserves exact match
                    # with Conductor crossfades, phrase-swap guard, and Visual DNA).
                    if screen_pal is not None and (screen_sec < 0 or state.get('sectionIdx') == screen_sec):
                        state['a'] = screen_pal['a']
                        state['b'] = screen_pal['b']
                        state['c'] = screen_pal['c']
                        state['w'] = screen_pal['w']
                        state['deep'] = screen_pal['deep']
                elif live:
                    state = {
                        't': t_media + lat_sec,
                        'section': str(live.get('section') or 'verse'),
                        'beat': float(live.get('beat') or 0.0),
                        'bar': float(live.get('bar') or 0.0),
                        'beatPhase': float(live.get('beatPhase') or 0.0),
                        'rms': float(live.get('rms') or 0.4),
                        'sub': float(live.get('sub') or 0.3),
                        'pan': float(live.get('pan') if live.get('pan') is not None else 0.5),
                        'kick': float(live.get('kick') or 0.0),
                        'snare': float(live.get('snare') or 0.0),
                        'hat': float(live.get('hat') or 0.0),
                        'dim': float(live.get('dim') if live.get('dim') is not None else 1.0),
                        'flash': float(live.get('flash') or 0.0),
                        'a': tuple(live.get('a') or (255, 80, 160)),
                        'b': tuple(live.get('b') or (60, 200, 255)),
                        'c': tuple(live.get('c') or (180, 120, 255)),
                        'w': tuple(live.get('w') or (255, 255, 255)),
                        'deep': tuple(live.get('deep') or (20, 15, 30)),
                    }
                else:
                    continue
                self._emit_to_target(target, state, seq)

            elapsed = time.monotonic() - t_start
            if elapsed < interval:
                time.sleep(interval - elapsed)


_bridge = HardwareBridgeManager()


def get_bridge():
    return _bridge
