/**
 * Metropolis 3D Ribbon Sky-Comets & Luminous Light-Trails.
 *
 * One instanced draw call renders up to 36 multi-segment curved 3D HDR light ribbons:
 *  - High-altitude shooting comets arcing majestically across the stormy night sky
 *  - Mid-altitude luminous cyber-ribbons weaving in graceful 3D Lissajous curves
 *    between the Central Megaspire and the 4 outer Landmark Spires!
 *
 * Each ribbon evaluates its exact analytical 3D trajectory along its tail in the
 * vertex shader (zero CPU per frame, 100% deterministic & seek-accurate).
 */
import { THREE, GLSL_COMMON } from './glsl.js';
import { createRng } from './world.js';

const COUNTS = [36, 24, 14];

const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aComet;       // x = seed1, y = seed2, z = speed/dir, w = kind (0=sky meteor arc, 1=city ribbon)
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;

const float TAU = 6.28318530718;

/** Exact analytical 3D position of comet \`c\` at continuous time \`tau\`. */
vec3 cometPos(vec4 c, float tau) {
    float s1 = c.x, s2 = c.y;
    float dir = c.z >= 0.0 ? 1.0 : -1.0;
    float spd = abs(c.z);
    float rx0 = riverX(uTravel + 110.0);
    if (c.w < 0.5) {
        // 0: Majestic high-altitude shooting comets arcing across the entire 360° storm sky!
        float cycle = fract(tau * (0.045 + 0.04 * spd) + s1);
        float a = s2 * TAU + dir * 0.25 * cycle;
        float span = mix(-360.0, 360.0, cycle);
        float lateral = (s1 - 0.5) * 260.0;
        float arch = sin(cycle * 3.14159265);
        float y = 82.0 + 98.0 * arch + 35.0 * s2;
        float ca = cos(a), sa = sin(a);
        return vec3(rx0 + span * ca - lateral * sa, y, -110.0 + span * sa + lateral * ca);
    } else {
        // 1: Luminous cyber-ribbons gliding smoothly in 3D Lissajous curves over the winding river!
        float w = tau * (0.24 + 0.18 * spd) * dir + s1 * TAU;
        float rx = 75.0 + 135.0 * s2;
        float rz = 85.0 + 145.0 * fract(s1 * 5.3);
        float freqX = 1.0 + floor(s2 * 2.0);
        float freqZ = 1.0 + floor(fract(s1 * 3.7) * 2.0);
        float x = rx0 + cos(w * freqX + s2 * 4.0) * rx;
        float z = -110.0 + sin(w * freqZ + s1 * 5.0) * rz;
        float y = 68.0 + 46.0 * sin(w * 1.5 + s2 * TAU);
        return vec3(x, y, z);
    }
}

void main() {
    float isSky = aComet.w < 0.5 ? 1.0 : 0.0;
    float along = position.x + 0.5;          // 0 = blazing head, 1 = tapered tail tip
    float trailDur = isSky > 0.5 ? (1.6 + 1.1 * uHeat) : (2.2 + 1.4 * uHeat);
    float tSample = uT - along * trailDur;
    float eps = 0.04;

    vec3 p0 = cometPos(aComet, tSample);
    vec3 pNext = cometPos(aComet, tSample + eps);
    vec3 tang = normalize(pNext - p0 + vec3(0.0001));
    vec3 toCam = normalize(cameraPosition - p0);
    vec3 side = normalize(cross(tang, toCam));

    // Taper width smoothly from bold glowing comet head down to a silky wispy tail (no beat jitter).
    float width = (isSky > 0.5 ? 1.35 : 0.95) * (1.0 - 0.72 * along);
    vec3 worldPos = p0 + side * (position.y * width);

    // Fade cleanly at start/end of sky meteor cycles so comets never pop across the horizon!
    float cycleFade = 1.0;
    if (isSky > 0.5) {
        float cyc = fract(tSample * (0.045 + 0.04 * abs(aComet.z)) + aComet.x);
        cycleFade = smoothstep(0.0, 0.14, cyc) * smoothstep(1.0, 0.84, cyc);
    }

    vec3 baseCol = aComet.x < 0.45 ? uPalA : (aComet.x < 0.8 ? uPalB : uPalC);
    vCol = mix(baseCol, uPalW, 0.35 + 0.35 * (1.0 - along));
    vUv = vec2(along, uv.y);
    vWorldPos = worldPos;
    vAlpha = cycleFade * (0.62 + 0.62 * uHeat + 0.14 * uEvolve) * blackoutMask(uT);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;

void main() {
    if (vAlpha < 0.01) discard;
    float along = vUv.x;
    float across = abs(vUv.y - 0.5) * 2.0;

    // Hot glowing star-like plasma core at the comet head + silky luminous ribbon tail!
    float core = exp(-across * across * 16.0);
    float halo = exp(-across * across * 3.2) * 0.45;
    float headFlare = exp(-pow(along * 16.0, 2.0)) * 3.0;
    float tail = pow(1.0 - along, 1.85) * 0.95;
    float sparkle = 0.82 + 0.18 * sin(along * 42.0 - uNow * 14.0);

    vec3 col = mix(vCol, vec3(1.0), headFlare * 0.45) * (core + halo) * (headFlare + tail * sparkle) * vAlpha;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Comets {
    constructor(globals) {
        const quad = new THREE.PlaneGeometry(1, 1, 28, 1);
        this.geometry = new THREE.InstancedBufferGeometry();
        this.geometry.index = quad.index;
        this.geometry.setAttribute('position', quad.getAttribute('position'));
        this.geometry.setAttribute('uv', quad.getAttribute('uv'));
        this._data = new Float32Array(COUNTS[0] * 4);
        this._attr = new THREE.InstancedBufferAttribute(this._data, 4);
        this.geometry.setAttribute('aComet', this._attr);

        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: { ...globals },
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 32;
        this.tier = -1;
        this.setQuality(0);
    }

    setQuality(tier) {
        if (tier === this.tier) return;
        this.tier = tier;
        const n = COUNTS[tier] || COUNTS[2];
        const rand = createRng(4049981);
        const data = this._data;
        for (let i = 0; i < n; i++) {
            const kind = i < Math.floor(n * 0.55) ? 0 : 1;
            const dir = rand() < 0.5 ? 1 : -1;
            const spd = (0.65 + 0.85 * rand()) * dir;
            const o = i * 4;
            data[o] = rand();
            data[o + 1] = rand();
            data[o + 2] = spd;
            data[o + 3] = kind;
        }
        this._attr.needsUpdate = true;
        this.geometry.instanceCount = n;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
    }
}
