/**
 * Metropolis world model — infinite winding S-curved Neon River navigating
 * through an evolving 360° cyberpunk megalopolis.
 *
 * Pure JS (no DOM, no three.js) so unit tests run cleanly in Node.
 * Every world point `worldZ` maps to song time `tau = worldZ / U`, so as you
 * navigate along the winding river you literally see upcoming districts evolve
 * around the next river bend: misty harbor docks (intro) -> neon midtown (verse)
 * -> towering cyber-gorge (build) -> blackout canyon (pre-drop stop) ->
 * blazing overdrive megalopolis (drop).
 */
import { clamp, paletteFor, floorIndex } from '@rainy/lightshow';

export const FAR = 520;              // forward skyline visibility
export const BEHIND = 110;           // rear visibility (so 360° orbits never clip!)
export const RIVER_HALF_W = 26;      // river water half-width (52 units wide!)
export const MAGLEV_OFFSET = 35.5;   // East embankment elevated maglev track offset from riverX
export const BRIDGE_SPACING = 320;   // longitudinal spacing between cable-stayed bridges (worldZ = k * 320)
export const CITADEL_OFFSET = 160;   // Citadels sit strictly halfway between bridges (160 units clear!)
export const CITADEL_BANK_X = 52;    // lateral peninsula offset from riverX (clear of river, maglev & bridges!)

export const ROWS_MAX = 2048;
export const PAL_COLS = 4;
const ROWS_PER_SECOND = 9;

export const LABEL_HEAT = {
    intro: 0.22,
    verse: 0.5,
    build: 0.74,
    chorus: 0.88,
    drop: 1.0,
    breakdown: 0.26,
    outro: 0.2,
};

export const DRONE_FORM = {
    HALO: 0,
    HELIX: 1,
    VORTEX: 2,
    LOTUS: 3,
    CROWN: 4,
};

export function droneFormFor(label, phrase = 0) {
    if (label === 'build') return DRONE_FORM.VORTEX;
    if (label === 'drop') return phrase % 2 === 0 ? DRONE_FORM.CROWN : DRONE_FORM.LOTUS;
    if (label === 'chorus') return phrase % 2 === 0 ? DRONE_FORM.LOTUS : DRONE_FORM.HELIX;
    if (label === 'verse') return phrase % 2 === 0 ? DRONE_FORM.HELIX : DRONE_FORM.HALO;
    return DRONE_FORM.HALO;
}

/** Cruise speed along the winding river (units per second of music). */
export function speedFor(tempo) {
    return 24 * clamp((tempo || 120) / 120, 0.78, 1.32);
}

/**
 * Organic two-harmonic winding S-curve centerline X of the Neon River at worldZ.
 * Exact mirror of the GPU GLSL `riverX(wz)` helper.
 */
export function riverCenterX(wz) {
    return 60 * Math.sin(wz * 0.0085) + 24 * Math.cos(wz * 0.0185);
}

/** Tangent derivative dX/dZ of the river centerline at worldZ. */
export function riverSlopeX(wz) {
    return 60 * 0.0085 * Math.cos(wz * 0.0085) - 24 * 0.0185 * Math.sin(wz * 0.0185);
}

/** Bridge worldZ for bridge index `k`. */
export function bridgeWorldZ(k) {
    return k * BRIDGE_SPACING;
}

/** Waterfront Peninsula Citadel world position `{ x, z, side }` for district index `k`. */
export function citadelPos(k) {
    const z = k * BRIDGE_SPACING + CITADEL_OFFSET;
    const side = ((k % 2) + 2) % 2 === 0 ? -1 : 1; // alternate West / East riverbanks!
    // East bank sits slightly further out to give the elevated maglev viaduct generous clearance!
    const bankOff = side > 0 ? CITADEL_BANK_X + 6 : CITADEL_BANK_X;
    return { x: riverCenterX(z) + side * bankOff, z, side };
}

/** Minimum distance between any Citadel and every river bridge (verified by unit tests!). */
export function minCitadelBridgeDist(k) {
    const c = citadelPos(k);
    let best = Infinity;
    for (let b = k - 1; b <= k + 2; b++) {
        const bz = bridgeWorldZ(b);
        const bx = riverCenterX(bz);
        best = Math.min(best, Math.hypot(c.x - bx, c.z - bz));
    }
    return best;
}

export function createRng(seed) {
    let a = seed | 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function rowsFor(duration, maxRows = ROWS_MAX) {
    return clamp(Math.ceil((duration || 0) * ROWS_PER_SECOND), 64, maxRows);
}

export function poolEnvelope(src, rows) {
    const out = new Uint8Array(rows);
    const n = src ? src.length : 0;
    if (!n) return out;
    for (let r = 0; r < rows; r++) {
        const a = Math.floor((r * n) / rows);
        const b = Math.max(a + 1, Math.floor(((r + 1) * n) / rows));
        let peak = 0;
        for (let i = a; i < b && i < n; i++) if (src[i] > peak) peak = src[i];
        out[r] = peak;
    }
    return out;
}

export function smoothRows(src, radius) {
    const n = src.length;
    const out = new Uint8Array(n);
    let sum = 0, count = 0;
    for (let i = 0; i < Math.min(n, radius); i++) { sum += src[i]; count++; }
    for (let i = 0; i < n; i++) {
        const add = i + radius, drop = i - radius - 1;
        if (add < n) { sum += src[add]; count++; }
        if (drop >= 0) { sum -= src[drop]; count--; }
        out[i] = Math.round(sum / Math.max(1, count));
    }
    return out;
}

/** Bake audio bands + smoothed macro skyline mass into two RGBA textures. */
export function bakeEnvelopes(score, maxRows = ROWS_MAX) {
    const rows = rowsFor(score.duration, maxRows);
    const band = (k) => poolEnvelope(score.env[k], rows);
    const sub = band('sub'), bass = band('bass'), mid = band('mid'), high = band('high');
    const air = band('air'), rms = band('rms'), harm = band('harm');
    const perSecond = rows / Math.max(1, score.duration);
    const mass = smoothRows(rms, Math.max(1, Math.round(perSecond * 1.4)));
    const a = new Uint8Array(rows * 4), b = new Uint8Array(rows * 4);
    for (let r = 0; r < rows; r++) {
        const o = r * 4;
        a[o] = sub[r]; a[o + 1] = bass[r]; a[o + 2] = mid[r]; a[o + 3] = high[r];
        b[o] = air[r]; b[o + 1] = rms[r]; b[o + 2] = mass[r]; b[o + 3] = harm[r];
    }
    return { rows, a, b };
}

export function sectionPalettes(score, accentHue, opts = {}) {
    const genre = (score.profile && score.profile.genre) || 'pop';
    const modePref = score.paletteMode || opts.paletteMode || 'key';
    const coverPalette = opts.coverPalette || null;
    const hueShift = opts.hueShift || 0;
    return score.sections.map((s) => paletteFor({
        accentHue,
        key: s.key,
        mode: s.mode,
        label: s.label,
        genre,
        paletteMode: modePref,
        coverPalette,
        pinHue: Number.isFinite(s.pinHue) ? s.pinHue : (Number.isFinite(score.pinHue) ? score.pinHue : null),
        hueShift,
    }));
}

/**
 * Bake every song moment's colour + architectural district evolution into a 4-wide RGBA texture:
 *   col 0 = palA, alpha = section energy
 *   col 1 = palB, alpha = section heat (drives district height & neon density!)
 *   col 2 = palC, alpha = build-up tension (raises cyber-gorge walls!)
 *   col 3 = palW, alpha = pre-drop blackout stop (darkens upcoming canyon!)
 */
export function bakePalettes(score, palettes, rows) {
    const W = PAL_COLS * 4;
    const out = new Uint8Array(rows * W);
    const secs = score.sections;
    const dur = Math.max(1e-3, score.duration);
    const tone = (i) => {
        const s = secs[i], p = palettes[i];
        return [
            p.a[0], p.a[1], p.a[2], 255 * clamp(s.energy ?? 0.5, 0, 1),
            p.b[0], p.b[1], p.b[2], 255 * (LABEL_HEAT[s.label] ?? 0.45),
            p.c[0], p.c[1], p.c[2], 0,
            p.w[0], p.w[1], p.w[2], 0,
        ];
    };
    const stops = score.events.filter((e) => e.type === 'stop');
    const edge = (label) => (label === 'drop' ? 0.14 : 1.0);
    let i = 0;
    for (let r = 0; r < rows; r++) {
        const t = ((r + 0.5) / rows) * dur;
        while (i + 1 < secs.length && secs[i + 1].t0 <= t) i++;
        const sec = secs[i], next = secs[i + 1];
        const cur = tone(i);
        let other = null, k = 0;
        if (next && next.t0 - t < edge(next.label)) {
            other = tone(i + 1);
            k = 0.5 * (1 - (next.t0 - t) / edge(next.label));
        } else if (i > 0 && t - sec.t0 < edge(sec.label)) {
            other = tone(i - 1);
            k = 0.5 * (1 - (t - sec.t0) / edge(sec.label));
        }
        const o = r * W;
        for (let c = 0; c < W; c++) out[o + c] = Math.round(other ? cur[c] + (other[c] - cur[c]) * k : cur[c]);
        out[o + 11] = Math.round(255 * buildAt(score, sec, next, t));
        out[o + 15] = stops.some((e) => t >= e.t && t < e.t + (e.dur || 0.3)) ? 255 : 0;
    }
    return out;
}

function buildAt(score, sec, next, t) {
    if (sec.label === 'build') return clamp((t - sec.t0) / Math.max(0.1, sec.t1 - sec.t0), 0, 1);
    const lead = score.period * (score.meter || 4) * 2;
    if (next && (next.label === 'drop' || next.label === 'chorus') && next.t0 - t < lead) {
        return 0.5 * (1 - (next.t0 - t) / lead);
    }
    return 0;
}

export function lastEvent(score, type, t, horizon = 12) {
    const ev = score.events;
    let lo = 0, hi = ev.length - 1, i = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ev[mid].t <= t) { i = mid; lo = mid + 1; } else hi = mid - 1;
    }
    for (; i >= 0 && t - ev[i].t <= horizon; i--) if (ev[i].type === type) return ev[i];
    return null;
}

export function lastHits(score, type, t, n, minStrength = 0.35) {
    const o = score.onsets[type];
    const out = [];
    for (let i = floorIndex(o.t, t); i >= 0 && out.length < n && t - o.t[i] < 6; i--) {
        if (o.s[i] >= minStrength) out.push([o.t[i], o.s[i]]);
    }
    while (out.length < n) out.push([-1e3, 0]);
    return out;
}
