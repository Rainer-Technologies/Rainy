/**
 * Metropolis 3D Sky-Drone Light Show — up to 2,400 synchronized luminous aerial drones.
 *
 * Hovering above the island and Central Megaspire, the swarm smoothly morphs in
 * the vertex shader between 5 sculptural 3D formations synced to the song's
 * sections and 8-bar phrases (zero CPU per frame, 100% seek-accurate):
 *   0 HALO   — serene orbital constellation rings
 *   1 HELIX  — towering 3D double-helix spiraling around the Megaspire
 *   2 VORTEX — accelerating converging energy funnel during build-ups
 *   3 LOTUS  — blooming 3D kinetic torus-knot / mandala flower
 *   4 CROWN  — explosive audio-reactive geodesic dome & radiant crown
 */
import { THREE, GLSL_COMMON } from './glsl.js';
import { createRng } from './world.js';

const COUNTS = [2400, 1400, 700];

const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aDrone;       // x = normalized idx 0..1, y = rand1, z = rand2, w = rand3
uniform float uFormA, uFormB, uMorph, uSize, uSwarmGain;
varying vec3 vCol;
varying float vAlpha;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

vec3 formPos(float form, vec4 d) {
    float u = d.x;
    float r1 = d.y, r2 = d.z, r3 = d.w;
    float spin = uBar * 0.35;

    if (form < 0.5) {
        // 0: HALO — serene dual tilted orbital constellation rings above the bay
        float ring = step(0.5, r1);
        float a = u * TAU * 3.0 + spin * (ring > 0.5 ? -0.6 : 0.8);
        float rad = mix(64.0, 96.0, ring) + (r2 - 0.5) * 10.0;
        float y = 104.0 + sin(a * 2.0 + uNow * 0.4) * (10.0 + 8.0 * ring) + (r3 - 0.5) * 8.0;
        return vec3(cos(a) * rad, y, sin(a) * rad);
    } else if (form < 1.5) {
        // 1: HELIX — monumental 3D double-helix ribbon twisting up around the Megaspire
        float strand = step(0.5, r1);
        float h = u;
        float a = h * TAU * 3.0 + strand * PI + spin * 1.1;
        float rad = 42.0 + 18.0 * sin(h * PI) + (r2 - 0.5) * 6.0 + 5.0 * uBass;
        float y = 36.0 + h * 118.0 + (r3 - 0.5) * 4.0;
        return vec3(cos(a) * rad, y, sin(a) * rad);
    } else if (form < 2.5) {
        // 2: VORTEX — build-up converging energy tornado tightening into the spire summit!
        float h = u;
        float speed = 1.5 + 3.0 * uBuild;
        float a = h * TAU * 5.0 - uNow * speed + r1 * TAU;
        float tight = mix(1.0, 0.45, uBuild);
        float rad = (24.0 + 78.0 * h * h) * tight + (r2 - 0.5) * 5.0;
        float y = 44.0 + h * 110.0 + uBuild * 16.0;
        return vec3(cos(a) * rad, y, sin(a) * rad);
    } else if (form < 3.5) {
        // 3: LOTUS — blooming 3D kinetic torus-knot / geometric cyber-flower!
        float t = u * TAU;
        float petals = 5.0;
        float p = t * 2.0 + spin * 0.9;
        float q = t * petals - spin * 1.3;
        float bloom = 1.0 + 0.24 * uBass + 0.18 * uKick;
        float majorR = 64.0 * bloom;
        float minorR = (22.0 + 10.0 * sin(q)) * bloom;
        float rad = majorR + minorR * cos(q) + (r2 - 0.5) * 4.0;
        float y = 112.0 + minorR * sin(q) * 0.95 + (r3 - 0.5) * 5.0;
        return vec3(cos(p) * rad, y, sin(p) * rad);
    } else {
        // 4: CROWN — explosive 3D audio-reactive geodesic dome & supernova halo!
        float phi = acos(1.0 - 0.85 * u);
        float theta = u * 137.508 * 0.5 + spin * 1.2;
        float wave = 1.0 + 0.14 * sin(phi * 10.0 - uBeat * PI) * (0.4 + 0.8 * uSub) + 0.16 * uKick;
        float R = 96.0 * wave;
        vec3 p = vec3(sin(phi) * cos(theta) * R, 62.0 + cos(phi) * R * 0.82, sin(phi) * sin(theta) * R);
        return p + (vec3(r1, r2, r3) - 0.5) * 4.5;
    }
}

void main() {
    vec3 pA = formPos(uFormA, aDrone);
    vec3 pB = formPos(uFormB, aDrone);
    // Staggered organic morph centered gracefully over the upcoming river bend!
    float localM = clamp((uMorph * 1.45) - aDrone.y * 0.45, 0.0, 1.0);
    localM = localM * localM * (3.0 - 2.0 * localM);
    vec3 pos = mix(pA, pB, localM) + vec3(riverX(uTravel + 140.0), 0.0, -140.0);
    pos.y += sin(localM * PI) * 14.0 * (0.4 + 0.6 * aDrone.z);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = max(2.0, -mv.z);
    float pulse = 0.75 + 0.45 * uKick + 0.85 * uHat * step(0.82, aDrone.z);
    gl_PointSize = clamp((1.5 + 1.8 * aDrone.w) * uSize * pulse / depth, 1.4, 11.0);

    vec3 c1 = mix(uPalA, uPalB, aDrone.x);
    vec3 c2 = mix(c1, uPalC, smoothstep(0.55, 0.95, aDrone.y));
    vCol = mix(c2, uPalW, 0.25 + 0.4 * uKick + 0.35 * step(0.92, aDrone.z) * uHat);

    float twinkle = 0.6 + 0.4 * sin(uNow * (2.0 + 5.0 * aDrone.w) + aDrone.x * 80.0);
    float blk = blackoutMask(uT);
    vAlpha = twinkle * (0.65 + 0.65 * uHeat + 0.45 * uKick) * uSwarmGain * blk;
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vCol;
varying float vAlpha;
void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = exp(-d * d * 24.0);
    float halo = smoothstep(0.5, 0.02, d) * 0.42;
    gl_FragColor = vec4(vCol * (core * 1.6 + halo) * vAlpha * uDim, 1.0);
}`;

export class Drones {
    constructor(globals) {
        this.uniforms = {
            ...globals,
            uFormA: { value: 0 },
            uFormB: { value: 0 },
            uMorph: { value: 1 },
            uSize: { value: 300 },
            uSwarmGain: { value: 1.0 },
        };
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
        });
        this.mesh = new THREE.Points(new THREE.BufferGeometry(), this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 34;
        this.tier = -1;
        this._curForm = 0;
        this._prevForm = 0;
        this._morphStart = 0;
        this._morphDur = 2.4;
        this.setQuality(0);
    }

    reset() {
        this._curForm = 0;
        this._prevForm = 0;
        this._morphStart = -1e3;
    }

    setQuality(tier) {
        if (tier === this.tier) return;
        this.tier = tier;
        const n = COUNTS[tier] || COUNTS[2];
        const rand = createRng(7712345);
        const arr = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
            arr.set([i / n, rand(), rand(), rand()], i * 4);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('aDrone', new THREE.BufferAttribute(arr, 4));
        geo.setDrawRange(0, n);
        this.mesh.geometry.dispose();
        this.mesh.geometry = geo;
    }

    update(t, targetForm, jumped, pixelsPerUnit, gain) {
        if (targetForm !== this._curForm) {
            this._prevForm = jumped ? targetForm : this._curForm;
            this._curForm = targetForm;
            this._morphStart = t;
        }
        const m = (jumped || t < this._morphStart)
            ? 1
            : Math.max(0, Math.min(1, (t - this._morphStart) / this._morphDur));
        this.uniforms.uFormA.value = this._prevForm;
        this.uniforms.uFormB.value = this._curForm;
        this.uniforms.uMorph.value = m;
        this.uniforms.uSize.value = pixelsPerUnit * 0.25;
        this.uniforms.uSwarmGain.value = gain;
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
