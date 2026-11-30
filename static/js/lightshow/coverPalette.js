/**
 * Album-cover dominant palette extraction in OKLCH space.
 *
 * Samples a track's cover image down to 32×32 on an offscreen canvas and builds
 * a chroma-weighted circular OKLCH hue histogram to find a vibrant primary hue
 * and a well-separated secondary hue. Results are LRU-cached by URL so repeat
 * tracks and seeks cost nothing.
 *
 * Pure pixel-buffer extraction (`extractCoverPaletteFromPixels`) is exported so
 * unit tests and headless callers can run it without DOM/canvas.
 */
import { rgbToOklab } from './palette.js';

const BINS = 36;           // 10° per OKLCH hue bin
const MIN_CHROMA = 0.045;  // ignore near-grey pixels
const MIN_L = 0.16;
const MAX_L = 0.92;
const CACHE_LIMIT = 32;
const RAD2DEG = 180 / Math.PI;

/** Circular distance in bins (0..BINS/2). */
function binDist(a, b) {
    const d = Math.abs(a - b);
    return Math.min(d, BINS - d);
}

/**
 * Extract `{ primaryHue, secondaryHue, chroma }` in OKLCH degrees from an RGBA
 * byte buffer (`Uint8ClampedArray` / `Uint8Array`), or `null` if the artwork is
 * effectively monochrome.
 */
export function extractCoverPaletteFromPixels(rgba) {
    if (!rgba || rgba.length < 4) return null;
    const weights = new Float64Array(BINS);
    const cosSum = new Float64Array(BINS);
    const sinSum = new Float64Array(BINS);
    const chromaSum = new Float64Array(BINS);
    let totalWeight = 0;

    for (let i = 0; i + 3 < rgba.length; i += 4) {
        if (rgba[i + 3] < 128) continue;
        const [L, a, b] = rgbToOklab([rgba[i], rgba[i + 1], rgba[i + 2]]);
        if (L < MIN_L || L > MAX_L) continue;
        const C = Math.hypot(a, b);
        if (C < MIN_CHROMA) continue;
        const hue = ((Math.atan2(b, a) * RAD2DEG) % 360 + 360) % 360;
        const bin = Math.floor((hue / 360) * BINS) % BINS;
        // Favour vivid, mid-luminance tones (avoid muddy darks and washed whites).
        const lFactor = 1 - Math.abs(L - 0.58) * 1.1;
        const w = C * C * Math.max(0.2, lFactor);
        weights[bin] += w;
        const rad = (hue * Math.PI) / 180;
        cosSum[bin] += Math.cos(rad) * w;
        sinSum[bin] += Math.sin(rad) * w;
        chromaSum[bin] += C * w;
        totalWeight += w;
    }

    if (totalWeight <= 1e-5) return null;

    // 3-bin circular smoothing so border hues don't split peak weight.
    const smoothW = new Float64Array(BINS);
    for (let i = 0; i < BINS; i++) {
        smoothW[i] = 0.25 * weights[(i + BINS - 1) % BINS]
            + 0.50 * weights[i]
            + 0.25 * weights[(i + 1) % BINS];
    }

    let pBin = 0;
    for (let i = 1; i < BINS; i++) {
        if (smoothW[i] > smoothW[pBin]) pBin = i;
    }

    const meanHue = (center) => {
        let cs = 0, sn = 0, ch = 0, tw = 0;
        for (let off = -1; off <= 1; off++) {
            const idx = (center + off + BINS) % BINS;
            cs += cosSum[idx];
            sn += sinSum[idx];
            ch += chromaSum[idx];
            tw += weights[idx];
        }
        const hue = tw > 0
            ? ((Math.atan2(sn, cs) * RAD2DEG) % 360 + 360) % 360
            : (center + 0.5) * (360 / BINS);
        return { hue, chroma: tw > 0 ? ch / tw : 0.14 };
    };

    const primary = meanHue(pBin);

    // Secondary hue: strongest bin at least 50° away from the primary peak.
    let sBin = -1, sBest = 0;
    for (let i = 0; i < BINS; i++) {
        if (binDist(i, pBin) < 5) continue;
        if (smoothW[i] > sBest) {
            sBest = smoothW[i];
            sBin = i;
        }
    }

    const secondaryHue = sBin >= 0 && sBest >= smoothW[pBin] * 0.12
        ? meanHue(sBin).hue
        : (primary.hue + 145) % 360;

    return {
        primaryHue: primary.hue,
        secondaryHue,
        chroma: primary.chroma,
    };
}

const _cache = new Map();
const _pending = new Map();

function remember(url, val) {
    _cache.delete(url);
    _cache.set(url, val);
    if (_cache.size > CACHE_LIMIT) _cache.delete(_cache.keys().next().value);
}

/** Synchronous cache lookup for a cover URL (undefined if not loaded yet). */
export function getCachedCoverPalette(url) {
    return url ? _cache.get(url) : null;
}

/**
 * Load a cover image URL and extract its OKLCH palette asynchronously.
 * Safe against CORS failures (returns `null` without throwing).
 */
export function loadCoverPalette(url) {
    if (!url || typeof document === 'undefined' || typeof Image === 'undefined') {
        return Promise.resolve(null);
    }
    if (_cache.has(url)) return Promise.resolve(_cache.get(url));
    if (_pending.has(url)) return _pending.get(url);

    const job = new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const done = (pal) => {
            remember(url, pal);
            _pending.delete(url);
            resolve(pal);
        };
        img.onload = () => {
            try {
                const size = 32;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) return done(null);
                ctx.drawImage(img, 0, 0, size, size);
                const data = ctx.getImageData(0, 0, size, size).data;
                done(extractCoverPaletteFromPixels(data));
            } catch (e) {
                done(null);
            }
        };
        img.onerror = () => done(null);
        img.src = url;
    });

    _pending.set(url, job);
    return job;
}
