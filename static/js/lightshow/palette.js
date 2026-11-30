/**
 * Colour for the light show: OKLCH perceptual colorimetry + section palettes.
 *
 * All palette generation and transitions happen in Björn Ottosson's OKLab /
 * OKLCH space so every musical key has uniform perceptual brightness (no dim
 * blues or blown-out yellows) and complementary crossfades never dip through
 * muddy grey.
 *
 * Palette sources:
 *   - 'key'    (default) circle-of-fifths key + mode + genre temperament + app accent
 *   - 'cover'  dominant OKLCH hues extracted from the track's album artwork
 *   - 'hybrid' fuses album artwork hues with musical key & genre shifts
 */
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function hsl(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    s = clamp(s, 0, 1);
    l = clamp(l, 0, 1);
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
        t = ((t % 1) + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}

export function hexToHue(hex) {
    const r = parseInt(hex.substring(1, 3), 16) / 255;
    const g = parseInt(hex.substring(3, 5), 16) / 255;
    const b = parseInt(hex.substring(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max === min) return 0;
    const d = max - min;
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return h * 60;
}

// ------------------------------------------------------------------ OKLab / OKLCH

const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Convert sRGB [0..255] to OKLab [L, a, b]. */
export function rgbToOklab(rgb) {
    const r = srgbToLin(clamp(rgb[0] / 255, 0, 1));
    const g = srgbToLin(clamp(rgb[1] / 255, 0, 1));
    const b = srgbToLin(clamp(rgb[2] / 255, 0, 1));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
}

function oklabToLin(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    return [
        +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
}

const inGamut = (lin) =>
    lin[0] >= -1e-6 && lin[0] <= 1 + 1e-6 &&
    lin[1] >= -1e-6 && lin[1] <= 1 + 1e-6 &&
    lin[2] >= -1e-6 && lin[2] <= 1 + 1e-6;

/** Convert OKLab [L, a, b] to sRGB [0..255] (clamped). */
export function oklabToRgb(L, a, b, round = false) {
    const lin = oklabToLin(L, a, b);
    const r = linToSrgb(clamp(lin[0], 0, 1)) * 255;
    const g = linToSrgb(clamp(lin[1], 0, 1)) * 255;
    const bl = linToSrgb(clamp(lin[2], 0, 1)) * 255;
    return round ? [Math.round(r), Math.round(g), Math.round(bl)] : [r, g, bl];
}

/**
 * Perceptually uniform OKLCH (L 0..1, C 0..0.4, H degrees) -> sRGB [0..255].
 * Reduces chroma along the exact same L and H when out of sRGB gamut, so hues
 * never skew and stage brightness stays balanced across every key.
 */
export function oklch(L, C, H) {
    L = clamp(L, 0, 1);
    C = Math.max(0, C);
    const rad = (((H % 360) + 360) % 360) * DEG2RAD;
    const cosH = Math.cos(rad), sinH = Math.sin(rad);
    let lin = oklabToLin(L, C * cosH, C * sinH);
    if (!inGamut(lin)) {
        let lo = 0, hi = C;
        for (let i = 0; i < 12; i++) {
            const mid = 0.5 * (lo + hi);
            if (inGamut(oklabToLin(L, mid * cosH, mid * sinH))) lo = mid;
            else hi = mid;
        }
        lin = oklabToLin(L, lo * cosH, lo * sinH);
    }
    return [
        Math.round(linToSrgb(clamp(lin[0], 0, 1)) * 255),
        Math.round(linToSrgb(clamp(lin[1], 0, 1)) * 255),
        Math.round(linToSrgb(clamp(lin[2], 0, 1)) * 255),
    ];
}

/** Map a classic HSL/HSV colour-wheel hue (0..360) to its matching OKLCH hue. */
export function wheelToOklchHue(h) {
    const [, a, b] = rgbToOklab(hsl(h, 1, 0.5));
    return ((Math.atan2(b, a) * RAD2DEG) % 360 + 360) % 360;
}

/** Shortest-arc hue interpolation. */
export function mixHue(a, b, t) {
    const d = ((((b - a) % 360) + 540) % 360) - 180;
    return a + d * t;
}

export const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
export const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Perceptual blend between two sRGB colours in OKLab space. */
export function mixOklab(a, b, t) {
    if (t <= 0) return [a[0], a[1], a[2]];
    if (t >= 1) return [b[0], b[1], b[2]];
    const la = rgbToOklab(a), lb = rgbToOklab(b);
    return oklabToRgb(
        lerp(la[0], lb[0], t),
        lerp(la[1], lb[1], t),
        lerp(la[2], lb[2], t),
        false,
    );
}

export const toWhite = (c, t) => mixRgb(c, [255, 255, 255], t);

const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, 'G#': 8, 'D#': 9, 'A#': 10, F: 11 };

// Genre colour temperament: [hue pull (wheel deg), pull strength, chroma scale, secondary offset]
const GENRE_TONE = {
    edm:        [270, 0.15, 1.0, 180],
    pop:        [320, 0.10, 0.95, 150],
    rock:       [18, 0.40, 0.95, 35],
    hiphop:     [285, 0.30, 0.9, 140],
    latin:      [335, 0.25, 1.0, 120],
    chill:      [200, 0.25, 0.6, 45],
    orchestral: [42, 0.40, 0.75, 180],
};

// Per-section tweaks: [secondary offset multiplier, chroma multiplier, OKLCH lightness]
// Tuned for additive stage lighting: deep vivid colours without pastel washout.
const LABEL_TONE = {
    intro:     [0.4, 0.78, 0.59],
    verse:     [0.6, 0.92, 0.61],
    build:     [0.8, 0.96, 0.64],
    chorus:    [1.0, 1.00, 0.65],
    drop:      [1.0, 1.00, 0.67],
    breakdown: [0.3, 0.80, 0.56],
    outro:     [0.4, 0.72, 0.57],
};

/**
 * @param {object} opts
 * @param {number} opts.accentHue
 * @param {string} [opts.key]
 * @param {string} [opts.mode]
 * @param {string} [opts.label]
 * @param {string} [opts.genre]
 * @param {boolean} [opts.swap]
 * @param {'key'|'cover'|'hybrid'} [opts.paletteMode]
 * @param {{ primaryHue: number, secondaryHue?: number, chroma?: number }|null} [opts.coverPalette]
 * @param {number|null} [opts.pinHue]   explicit user hue override (0..360 wheel deg)
 * @param {number} [opts.hueShift]      subtle per-song visual DNA hue offset (OKLCH deg)
 * @returns {{a:number[], b:number[], c:number[], w:number[], deep:number[]}}
 *   a = primary, b = secondary, c = tertiary, w = tinted white, deep = ambience
 */
export function paletteFor({
    accentHue, key, mode, label, genre, swap,
    paletteMode = 'key', coverPalette = null, pinHue = null, hueShift = 0,
}) {
    const [pull, strength, sat, off] = GENRE_TONE[genre] || GENRE_TONE.pop;
    const [offMul, satMul, okL] = LABEL_TONE[label] || LABEL_TONE.verse;
    const s = sat * satMul;
    const o = off * offMul;
    const chroma = 0.28 * s;

    let okH;
    let okB;
    const hasCover = coverPalette && Number.isFinite(coverPalette.primaryHue);

    if (pinHue != null && Number.isFinite(pinHue)) {
        okH = wheelToOklchHue(pinHue);
        okB = okH + o;
    } else {
        let h = accentHue;
        if (key && key in FIFTHS) h = mixHue(accentHue, FIFTHS[key] * 30, 0.5);
        h = mode === 'minor' ? mixHue(h, 235, 0.18) : mixHue(h, 30, 0.1);
        h = mixHue(h, pull, strength);
        const musicOkH = wheelToOklchHue(h) + (hueShift || 0);

        if (paletteMode === 'cover' && hasCover) {
            const modeNudge = mode === 'minor' ? -8 : 6;
            okH = coverPalette.primaryHue + modeNudge;
            okB = Number.isFinite(coverPalette.secondaryHue)
                ? mixHue(coverPalette.secondaryHue, okH + o, 0.25)
                : okH + o;
        } else if (paletteMode === 'hybrid' && hasCover) {
            okH = mixHue(musicOkH, coverPalette.primaryHue, 0.62);
            okB = Number.isFinite(coverPalette.secondaryHue)
                ? mixHue(okH + o, coverPalette.secondaryHue, 0.5)
                : okH + o;
        } else {
            okH = musicOkH;
            okB = okH + o;
        }
    }

    const stageOklch = (L, C, H) => {
        const rgb = oklch(L, C, H);
        const mx = Math.max(rgb[0], rgb[1], rgb[2]);
        const peak = 255 * clamp(0.72 + (L - 0.56) * 2.4, 0.72, 0.98);
        if (mx < 1 || mx >= peak) return rgb;
        const k = lerp(1, peak / mx, 0.85);
        return [
            Math.min(255, Math.round(rgb[0] * k)),
            Math.min(255, Math.round(rgb[1] * k)),
            Math.min(255, Math.round(rgb[2] * k)),
        ];
    };

    let a = stageOklch(okL, chroma, okH);
    let b = stageOklch(okL, chroma, okB);
    if (swap) [a, b] = [b, a];
    return {
        a,
        b,
        c: stageOklch(clamp(okL + 0.04, 0, 0.88), chroma * 0.88, okH - o * 0.5),
        w: oklch(0.96, 0.03, okH),
        deep: oklch(0.28, 0.09 * s, okH),
    };
}

/** Move palette `cur` toward `target` by t (0..1) in perceptual OKLab space, in place. */
export function blendPalette(cur, target, t) {
    if (t <= 0) return;
    if (t >= 1) {
        for (const k of ['a', 'b', 'c', 'w', 'deep']) {
            const c = cur[k], d = target[k];
            c[0] = d[0];
            c[1] = d[1];
            c[2] = d[2];
        }
        return;
    }
    for (const k of ['a', 'b', 'c', 'w', 'deep']) {
        const next = mixOklab(cur[k], target[k], t);
        const c = cur[k];
        c[0] = next[0];
        c[1] = next[1];
        c[2] = next[2];
    }
}
