/**
 * Shared GLSL helpers & uniforms for the Infinite Navigating Neon River Metropolis.
 *
 * Every fragment/vertex can evaluate the exact winding river curve `riverX(wz)`
 * AND sample the song's baked future/present musical envelopes & district palettes
 * at `tau = wz / uU`, so districts literally evolve around each bend of the river!
 */
import * as THREE from './vendor/three/three.module.min.js';

export { THREE };

export function setLinear(v, rgb, gain = 1) {
    v.set(
        Math.pow(Math.max(0, rgb[0]) / 255, 2.2) * gain,
        Math.pow(Math.max(0, rgb[1]) / 255, 2.2) * gain,
        Math.pow(Math.max(0, rgb[2]) / 255, 2.2) * gain,
    );
    return v;
}

export function blankTexture(r = 0, g = 0, b = 0, a = 255) {
    const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.needsUpdate = true;
    return tex;
}

export function rowsTexture(data, width, rows) {
    const tex = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
}

export function createGlobals() {
    const v3 = () => new THREE.Vector3();
    return {
        uT: { value: 0 },
        uNow: { value: 0 },
        uU: { value: 24 },           // world units navigated per second of music
        uTravel: { value: 0 },       // continuous worldZ distance navigated (t * uU)
        uDuration: { value: 1 },
        uScored: { value: 0 },       // 1 = baked score evolution, 0 = live audio fallback
        uDim: { value: 1 },
        uKick: { value: 0 },
        uSnare: { value: 0 },
        uHat: { value: 0 },
        uRms: { value: 0 },
        uSub: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uAir: { value: 0 },
        uHarm: { value: 0 },
        uBuild: { value: 0 },
        uStop: { value: 0 },
        uHeat: { value: 0.45 },
        uEvolve: { value: 0.5 },
        uRain: { value: 0.62 },
        uFogK: { value: 0.0028 },
        uBeat: { value: 0 },
        uBar: { value: 0 },
        uPalA: { value: v3() },
        uPalB: { value: v3() },
        uPalC: { value: v3() },
        uPalW: { value: v3() },
        uDeep: { value: v3() },
        uHorizon: { value: v3() },
        uEnvA: { value: null },
        uEnvB: { value: null },
        uPal: { value: null },
        uRing: { value: Array.from({ length: 4 }, () => new THREE.Vector4(-1e3, 0, 0, 0)) },
        uShock: { value: new THREE.Vector4(-1e3, 0, 0, 0) },
    };
}

export const GLSL_NOISE = /* glsl */`
#ifndef FBM_OCTAVES
#define FBM_OCTAVES 4
#endif
float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < FBM_OCTAVES; i++) {
        s += a * vnoise(p);
        p = p * 2.04 + 17.3;
        a *= 0.5;
    }
    return s;
}
`;

export const GLSL_COMMON = /* glsl */`
uniform float uT, uNow, uU, uTravel, uDuration, uScored, uDim;
uniform float uKick, uSnare, uHat, uRms, uSub, uBass, uMid, uHigh, uAir, uHarm;
uniform float uBuild, uStop, uHeat, uEvolve, uRain, uFogK, uBeat, uBar;
uniform vec3 uPalA, uPalB, uPalC, uPalW, uDeep, uHorizon;
uniform sampler2D uEnvA, uEnvB, uPal;
uniform vec4 uRing[4];
uniform vec4 uShock;

vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

/** Organic two-harmonic winding S-curve centerline X of the river at worldZ. */
float riverX(float wz) {
    return 60.0 * sin(wz * 0.0085) + 24.0 * cos(wz * 0.0185);
}

/** River tangent slope dX/dZ at worldZ. */
float riverSlope(float wz) {
    return 60.0 * 0.0085 * cos(wz * 0.0085) - 24.0 * 0.0185 * sin(wz * 0.0185);
}

/** World Z coordinate from camera-relative Z (camZ = uTravel - worldZ, so negative camZ = ahead!). */
float worldZOf(float camZ) { return uTravel - camZ; }

/** Song media time tau corresponding to worldZ. */
float tauOfWorldZ(float wz) { return wz / max(uU, 0.001); }

/** Normalized row coordinate into baked song textures. */
float rowOf(float tau) { return clamp(tau / max(uDuration, 1.0), 0.0, 1.0); }

vec4 palA(float tau) { vec4 c = texture2D(uPal, vec2(0.125, rowOf(tau))); return vec4(toLinear(c.rgb), c.a); }
vec4 palB(float tau) { vec4 c = texture2D(uPal, vec2(0.375, rowOf(tau))); return vec4(toLinear(c.rgb), c.a); }
vec4 palC(float tau) { vec4 c = texture2D(uPal, vec2(0.625, rowOf(tau))); return vec4(toLinear(c.rgb), c.a); }
vec4 palW(float tau) { vec4 c = texture2D(uPal, vec2(0.875, rowOf(tau))); return vec4(toLinear(c.rgb), c.a); }

/** Kick-drum neon ripple travelling outward from the active river anchor. */
float radialKickWave(float dist) {
    float w = 0.0;
    for (int i = 0; i < 4; i++) {
        float age = uT - uRing[i].x;
        if (age < 0.0 || age > 2.6) continue;
        float front = age * 155.0;
        float d = (dist - front) / (8.0 + front * 0.055);
        w += exp(-d * d) * uRing[i].y * exp(-age * 1.45);
    }
    return w;
}

/** Massive electromagnetic surge exploding outward on a drop. */
float radialDropShock(float dist) {
    float sAge = uT - uShock.x;
    if (sAge < 0.0 || sAge > 4.2) return 0.0;
    float front = sAge * 215.0;
    float d = (dist - front) / (12.0 + sAge * 26.0);
    return exp(-d * d) * uShock.y * exp(-sAge * 0.8);
}

/** Sector blackout mask combining live stopDepth + upcoming baked blackout canyon! */
float blackoutMask(float tau) {
    float bakedStop = palW(tau).a * uScored;
    float s = max(uStop, bakedStop);
    return 1.0 - 0.92 * smoothstep(0.05, 0.7, s);
}

/** Nocturnal coastal & river mist: low haze catches neon glow, high sky stays crisp midnight. */
vec3 applyBayFog(vec3 col, vec3 pos) {
    float dist = length(pos - cameraPosition);
    float d = max(dist - 55.0, 0.0);
    float f = 1.0 - exp(-d * uFogK);
    float lowHaze = exp(-max(pos.y, 0.0) * 0.025);
    vec3 fogCol = mix(uDeep * 0.07 + uHorizon * 0.09, uHorizon * 0.24 + uPalA * 0.06, lowHaze);
    return mix(col, fogCol * uDim, clamp(f * f * (0.85 + 0.15 * lowHaze), 0.0, 0.96));
}
`;
