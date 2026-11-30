"""Non-destructive per-song light show overrides.

User edits (beat timing nudge, downbeat phase shift, genre/intensity tweak,
palette mode / pinned hues, relabelled sections, custom drops/impacts/stops
and muted false-positive events) live in `song_lightshow_overrides`, separate
from the raw DSP score in `song_lightshows`. Re-analysing a song or upgrading
`ANALYZER_VERSION` preserves every hand-crafted override automatically.

Because `apply_overrides` runs server-side before returning a score, Web
Classic, 3D environments (Voyage/Metropolis), Rainy Mobile, and the physical
hardware bridge all inherit the exact same edits without duplicating logic.
"""
from bisect import bisect_left

VALID_GENRES = ('edm', 'pop', 'rock', 'hiphop', 'latin', 'chill', 'orchestral')
VALID_LABELS = ('intro', 'verse', 'build', 'chorus', 'drop', 'breakdown', 'outro')
VALID_PALETTE_MODES = ('key', 'cover', 'hybrid')
VALID_CUE_TYPES = ('drop', 'impact', 'stop', 'riser')

_MAX_ENTRIES = 64
_MUTE_TOLERANCE = 0.18


def _finite_float(val):
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if f == f and abs(f) != float('inf') else None


def sanitize_overrides(raw):
    """Validate and compact a raw overrides dict into a canonical sparse dict."""
    if not isinstance(raw, dict):
        return {}
    out = {}

    off = _finite_float(raw.get('offset_ms'))
    if off is not None:
        off_i = max(-500, min(500, int(round(off))))
        if off_i != 0:
            out['offset_ms'] = off_i

    shift = _finite_float(raw.get('downbeat_shift'))
    if shift is not None:
        shift_i = max(-3, min(3, int(round(shift))))
        if shift_i != 0:
            out['downbeat_shift'] = shift_i

    genre = raw.get('genre')
    if isinstance(genre, str) and genre in VALID_GENRES:
        out['genre'] = genre

    intensity = _finite_float(raw.get('intensity'))
    if intensity is not None:
        out['intensity'] = round(max(0.1, min(1.0, intensity)), 3)

    pal_mode = raw.get('palette_mode')
    if isinstance(pal_mode, str) and pal_mode in VALID_PALETTE_MODES:
        out['palette_mode'] = pal_mode

    pin_hue = _finite_float(raw.get('pin_hue'))
    if pin_hue is not None:
        out['pin_hue'] = round(pin_hue % 360.0, 1)

    sec_raw = raw.get('section_overrides')
    if isinstance(sec_raw, dict):
        sec_clean = {}
        for k, v in list(sec_raw.items())[:_MAX_ENTRIES]:
            if not isinstance(v, dict):
                continue
            try:
                idx = int(k)
            except (TypeError, ValueError):
                continue
            if idx < 0 or idx > 512:
                continue
            entry = {}
            lbl = v.get('label')
            if isinstance(lbl, str) and lbl in VALID_LABELS:
                entry['label'] = lbl
            shue = _finite_float(v.get('pin_hue'))
            if shue is not None:
                entry['pin_hue'] = round(shue % 360.0, 1)
            if entry:
                sec_clean[str(idx)] = entry
        if sec_clean:
            out['section_overrides'] = sec_clean

    cues_raw = raw.get('extra_cues')
    if isinstance(cues_raw, list):
        cues = []
        for item in cues_raw[:_MAX_ENTRIES]:
            if not isinstance(item, dict):
                continue
            t = _finite_float(item.get('t'))
            ctype = item.get('type')
            if t is None or t < 0 or ctype not in VALID_CUE_TYPES:
                continue
            cue = {'t': round(t, 3), 'type': ctype}
            dur = _finite_float(item.get('dur'))
            if ctype in ('stop', 'riser') and dur is not None:
                cue['dur'] = round(max(0.1, min(16.0, dur)), 3)
            elif ctype == 'stop':
                cue['dur'] = 0.35
            cues.append(cue)
        if cues:
            cues.sort(key=lambda c: c['t'])
            out['extra_cues'] = cues

    muted_raw = raw.get('muted_events')
    if isinstance(muted_raw, list):
        muted = []
        for v in muted_raw[:_MAX_ENTRIES]:
            t = _finite_float(v)
            if t is not None and t >= 0:
                muted.append(round(t, 3))
        if muted:
            out['muted_events'] = sorted(set(muted))

    return out


def _clamp_time(t, dur):
    if dur > 0:
        return round(max(0.0, min(dur, t)), 3)
    return round(max(0.0, t), 3)


def apply_overrides(score, overrides):
    """Return a patched copy of ``score`` with ``overrides`` applied cleanly."""
    if not isinstance(score, dict):
        return score
    ov = sanitize_overrides(overrides)
    if not ov:
        return score

    out = dict(score)
    dur = float(out.get('duration') or 0.0)
    dt = ov.get('offset_ms', 0) / 1000.0

    # ---- Beats & downbeats ----
    beats = list(out.get('beats') or [])
    downbeats = list(out.get('downbeats') or [])
    if dt != 0.0:
        beats = [_clamp_time(float(b) + dt, dur) for b in beats]
        downbeats = [_clamp_time(float(d) + dt, dur) for d in downbeats]

    db_shift = ov.get('downbeat_shift', 0)
    if db_shift != 0 and beats and downbeats:
        shifted = []
        n_b = len(beats)
        for d in downbeats:
            pos = bisect_left(beats, d)
            if pos >= n_b:
                idx = n_b - 1
            elif pos > 0 and abs(beats[pos - 1] - d) <= abs(beats[pos] - d):
                idx = pos - 1
            else:
                idx = pos
            new_idx = idx + db_shift
            if 0 <= new_idx < n_b:
                shifted.append(beats[new_idx])
        if shifted:
            downbeats = sorted(set(shifted))

    out['beats'] = beats
    out['downbeats'] = downbeats

    # ---- Onsets ----
    if dt != 0.0 and isinstance(out.get('onsets'), dict):
        new_onsets = {}
        for kind, items in out['onsets'].items():
            if isinstance(items, list):
                new_onsets[kind] = [
                    [_clamp_time(float(o[0]) + dt, dur), o[1]]
                    for o in items if isinstance(o, (list, tuple)) and len(o) >= 2
                ]
            else:
                new_onsets[kind] = items
        out['onsets'] = new_onsets

    # ---- Profile & palette defaults ----
    profile = dict(out.get('profile') or {'genre': 'pop', 'intensity': 0.6})
    if 'genre' in ov:
        profile['genre'] = ov['genre']
        profile['source'] = 'override'
    if 'intensity' in ov:
        profile['intensity'] = ov['intensity']
    out['profile'] = profile

    if 'palette_mode' in ov:
        out['paletteMode'] = ov['palette_mode']
    if 'pin_hue' in ov:
        out['pinHue'] = ov['pin_hue']

    # ---- Sections ----
    raw_secs = out.get('sections') or []
    sec_ov = ov.get('section_overrides') or {}
    new_secs = []
    for i, sec in enumerate(raw_secs):
        if not isinstance(sec, dict):
            continue
        s = dict(sec)
        if dt != 0.0:
            s['t0'] = 0.0 if i == 0 else _clamp_time(float(s.get('t0', 0.0)) + dt, dur)
            s['t1'] = round(dur, 3) if (i == len(raw_secs) - 1 and dur > 0) else _clamp_time(float(s.get('t1', dur)) + dt, dur)
            if s['t1'] < s['t0']:
                s['t1'] = s['t0']
        patch = sec_ov.get(str(i))
        if patch:
            if 'label' in patch:
                s['label'] = patch['label']
            if 'pin_hue' in patch:
                s['pinHue'] = patch['pin_hue']
        new_secs.append(s)
    out['sections'] = new_secs

    # ---- Events (mute false positives + inject user cues) ----
    muted = ov.get('muted_events') or []
    new_events = []
    for ev in (out.get('events') or []):
        if not isinstance(ev, dict):
            continue
        ev_t = float(ev.get('t', 0.0))
        if any(abs(ev_t - mt) <= _MUTE_TOLERANCE for mt in muted):
            continue
        e = dict(ev)
        if dt != 0.0:
            e['t'] = _clamp_time(ev_t + dt, dur)
        new_events.append(e)

    for cue in (ov.get('extra_cues') or []):
        e = {'t': _clamp_time(float(cue['t']), dur), 'type': cue['type'], 'user': True}
        if 'dur' in cue:
            e['dur'] = cue['dur']
        new_events.append(e)

    new_events.sort(key=lambda e: float(e.get('t', 0.0)))
    out['events'] = new_events
    out['overrides'] = ov
    return out
