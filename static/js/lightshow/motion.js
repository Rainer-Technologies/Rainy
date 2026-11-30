/**
 * Beat-locked motion helpers + deterministic per-song Visual DNA shared by
 * every environment.
 *
 * They are pure functions of the fractional beat number or song seed, so
 * anything built on them is locked to the music by construction and a seek
 * lands on the same picture as uninterrupted playback.
 */
import { smooth } from './palette.js';

/** Snap-and-hold motion: move during the first ~45% of each beat, then hold. */
export const stepEase = (b) => {
    const i = Math.floor(b);
    return i + smooth(Math.min(1, (b - i) * 2.2));
};

/** ±1 alternating on every beat, with an eased swing between. */
export const altBeat = (b) => Math.cos(Math.PI * stepEase(b));

/** Deterministic 0..1 noise for an integer-ish seed. */
export const hash = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * Deterministic Visual DNA for one song (from songId or a score fingerprint).
 * Gives two songs of the same genre/key distinct visual choreography while
 * staying 100% repeatable across plays, seeks, and devices.
 *
 * When `seed` is falsy / 0, returns neutral defaults (preserving test baselines).
 *
 * @param {number|string} seed
 * @returns {{ sceneOffset: number, hueShift: number, mirror: number, chaseMul: number }}
 */
export function songDna(seed) {
    let n = 0;
    if (typeof seed === 'number' && Number.isFinite(seed)) {
        n = Math.abs(Math.floor(seed));
    } else if (typeof seed === 'string' && seed.length) {
        for (let i = 0; i < seed.length; i++) {
            n = ((n * 31) + seed.charCodeAt(i)) >>> 0;
        }
    }
    if (!n) return { sceneOffset: 0, hueShift: 0, mirror: 1, chaseMul: 1 };
    const h1 = hash(n * 1.13 + 7);
    const h2 = hash(n * 2.71 + 19);
    const h3 = hash(n * 4.19 + 31);
    const h4 = hash(n * 6.07 + 53);
    return {
        sceneOffset: Math.floor(h1 * 6),
        hueShift: (h2 * 2 - 1) * 14,   // ±14° subtle OKLCH signature
        mirror: h3 < 0.5 ? -1 : 1,
        chaseMul: h4 < 0.35 ? 2 : 1,
    };
}
