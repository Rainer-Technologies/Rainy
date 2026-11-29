/**
 * Metropolis 360° Weather & Harbor Fireworks:
 *  - Camera-centered falling diagonal neon rain (works seamlessly at ANY 360° orbit or altitude!)
 *  - Urban mist / rising steam bokeh motes twinkling on hi-hats
 *  - World-space 3D firework bursts erupting over the Megaspire & harbor on drops, impacts & lyrics
 */
import { THREE, GLSL_COMMON, setLinear } from './glsl.js';
import { createRng } from './world.js';

const BOX = 150.0;
const RAIN_COUNTS = [2600, 1400, 620];
const MOTE_COUNTS = [2200, 1200, 550];
const SPARK_COUNTS = [1600, 900, 400];
export const BURSTS = 4;

const RAIN_VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aSeed;        // xyz = seed, w = 0 head / 1 tail
uniform float uWind;
varying float vA;
varying vec3 vCol;

void main() {
    float fall = uNow * (36.0 + 18.0 * aSeed.y) * (0.75 + 0.5 * uHeat);
    // Wrap seamlessly inside a 3D volume centered on the moving 360° camera!
    vec3 base = aSeed.xyz * ${BOX.toFixed(1)};
    base.x += uNow * uWind * 4.0;
    base.y -= fall;
    vec3 rel = mod(base - cameraPosition + ${(BOX * 0.5).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX * 0.5).toFixed(1)};
    vec3 p = cameraPosition + rel;

    float len = (1.6 + 2.3 * aSeed.x) * (0.7 + 0.55 * uRain);
    p.y += aSeed.w * len;
    p.x -= aSeed.w * uWind * 0.42;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    float fade = smoothstep(${(BOX * 0.48).toFixed(1)}, 20.0, length(rel)) * smoothstep(2.0, 10.0, depth);
    vA = (1.0 - aSeed.w * 0.72) * fade * uRain * (0.28 + 0.38 * uHeat + 0.32 * uKick);
    vCol = mix(mix(uPalA, uPalB, step(0.5, aSeed.x)), uPalW, 0.55);
}`;

const RAIN_FRAG = /* glsl */`
${GLSL_COMMON}
varying float vA;
varying vec3 vCol;
void main() {
    gl_FragColor = vec4(vCol * vA * uDim, 1.0);
}`;

const MOTE_VERT = /* glsl */`
${GLSL_COMMON}
attribute vec3 aSeed;
uniform float uSize;
varying float vTw, vMix, vFade;

void main() {
    vec3 base = aSeed * ${BOX.toFixed(1)};
    base.y += uNow * (1.2 + 1.6 * aSeed.x);
    vec3 rel = mod(base - cameraPosition + ${(BOX * 0.5).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX * 0.5).toFixed(1)};
    vec3 p = cameraPosition + rel + vec3(sin(uNow * 0.3 + aSeed.y * 30.0) * 1.4, 0.0, cos(uNow * 0.25 + aSeed.z * 30.0) * 1.4);
    p.y = max(0.5, p.y);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = max(1.5, -mv.z);
    gl_PointSize = clamp((1.0 + 2.2 * aSeed.x * aSeed.z) * uSize / depth, 1.0, 13.0);
    float twinkle = 0.42 + 0.58 * sin(uNow * (0.9 + 3.5 * aSeed.y) + aSeed.z * 48.0);
    vTw = twinkle + 1.6 * uHat * step(0.76, fract(aSeed.x * 7.3));
    vMix = fract(aSeed.x * 3.7 + aSeed.z);
    vFade = smoothstep(${(BOX * 0.48).toFixed(1)}, 22.0, length(rel)) * smoothstep(1.2, 8.0, depth);
}`;

const MOTE_FRAG = /* glsl */`
${GLSL_COMMON}
varying float vTw, vMix, vFade;
void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.04, d);
    vec3 warm = vec3(1.0, 0.78, 0.45);
    vec3 c = vMix < 0.45 ? uPalA : (vMix < 0.8 ? uPalB : warm);
    gl_FragColor = vec4(mix(c, uPalW, 0.3) * a * vTw * vFade * 0.42 * uDim, 1.0);
}`;

const SPARK_VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aDir;
attribute float aSlot;
uniform vec4 uBurst[${BURSTS}];       // x = media time, y = power, z = life (s), w = spread
uniform vec3 uBurstPos[${BURSTS}];    // world-space detonation centre
uniform vec3 uBurstCol[${BURSTS}];
uniform float uSize;
varying vec3 vCol;
varying float vA;

void main() {
    int s = int(aSlot + 0.5);
    vec4 b = uBurst[s];
    float age = uT - b.x;
    float life = b.z * (0.55 + 0.45 * aDir.w);
    if (age < 0.0 || age > life || b.y <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        vA = 0.0;
        vCol = vec3(0.0);
        return;
    }
    float reach = (1.0 - exp(-age * 2.4)) * (26.0 + 62.0 * aDir.w) * b.y * b.w;
    vec3 p = uBurstPos[s] + aDir.xyz * reach + vec3(0.0, -6.5 * age * age, 0.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float k = 1.0 - age / life;
    gl_PointSize = clamp((1.5 + 3.0 * aDir.w) * uSize * k / max(2.0, -mv.z), 1.2, 11.0);
    vA = k * k * (0.7 + 0.9 * b.y);
    vCol = mix(uBurstCol[s], vec3(1.0), 0.4 * k);
}`;

const SPARK_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vCol;
varying float vA;
void main() {
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(vCol * smoothstep(0.5, 0.0, d) * vA * max(uDim, 0.4), 1.0);
}`;

export class Weather {
    constructor(globals) {
        const blend = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false };
        this.rainU = { ...globals, uWind: { value: 1.5 } };
        this.moteU = { ...globals, uSize: { value: 300 } };
        this.sparkU = {
            ...globals,
            uSize: { value: 300 },
            uBurst: { value: Array.from({ length: BURSTS }, () => new THREE.Vector4(-1e3, 0, 1, 1)) },
            uBurstPos: { value: Array.from({ length: BURSTS }, () => new THREE.Vector3()) },
            uBurstCol: { value: Array.from({ length: BURSTS }, () => new THREE.Vector3(1, 1, 1)) },
        };

        this.rain = new THREE.LineSegments(new THREE.BufferGeometry(),
            new THREE.ShaderMaterial({ vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, uniforms: this.rainU, ...blend }));
        this.motes = new THREE.Points(new THREE.BufferGeometry(),
            new THREE.ShaderMaterial({ vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, uniforms: this.moteU, ...blend }));
        this.sparks = new THREE.Points(new THREE.BufferGeometry(),
            new THREE.ShaderMaterial({ vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: this.sparkU, ...blend }));

        this.group = new THREE.Group();
        for (const [obj, order] of [[this.motes, 40], [this.rain, 44], [this.sparks, 60]]) {
            obj.frustumCulled = false;
            obj.renderOrder = order;
            this.group.add(obj);
        }
        this.tier = -1;
        this._slot = 2;
        this.setQuality(0);
    }

    setQuality(tier) {
        if (tier === this.tier) return;
        this.tier = tier;
        const rand = createRng(20261129);
        const nr = RAIN_COUNTS[tier] || RAIN_COUNTS[2];
        const nm = MOTE_COUNTS[tier] || MOTE_COUNTS[2];
        const nk = SPARK_COUNTS[tier] || SPARK_COUNTS[2];

        const rain = new Float32Array(nr * 2 * 4);
        for (let i = 0; i < nr; i++) {
            const x = rand(), y = rand(), z = rand();
            rain.set([x, y, z, 0, x, y, z, 1], i * 8);
        }
        const motes = new Float32Array(nm * 3);
        for (let i = 0; i < motes.length; i++) motes[i] = rand();
        const dir = new Float32Array(nk * 4), slot = new Float32Array(nk);
        for (let i = 0; i < nk; i++) {
            const u = rand() * 2 - 1, a = rand() * Math.PI * 2, r = Math.sqrt(1 - u * u);
            dir.set([r * Math.cos(a), u * 0.75 + 0.25, r * Math.sin(a), rand()], i * 4);
            slot[i] = i % BURSTS;
        }
        const set = (obj, attrs) => {
            const geo = new THREE.BufferGeometry();
            for (const [name, arr, size] of attrs) geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
            geo.setDrawRange(0, attrs[0][1].length / attrs[0][2]);
            obj.geometry.dispose();
            obj.geometry = geo;
        };
        set(this.rain, [['aSeed', rain, 4]]);
        set(this.motes, [['aSeed', motes, 3]]);
        set(this.sparks, [['aDir', dir, 4], ['aSlot', slot, 1]]);
    }

    update(rainAmt, pixelsPerUnit) {
        this.moteU.uSize.value = pixelsPerUnit * 0.22;
        this.sparkU.uSize.value = pixelsPerUnit * 0.32;
        this.rain.visible = rainAmt > 0.02;
        const nr = this.rain.geometry.getAttribute('aSeed').count;
        this.rain.geometry.setDrawRange(0, Math.round(nr * Math.min(1, rainAmt)));
    }

    burst(t, pos, rgb, power, life = 2.2, spread = 1.0) {
        const s = this._slot;
        this._slot = s === 2 ? 3 : 2;
        this.sparkU.uBurst.value[s].set(t, power, life, spread);
        this.sparkU.uBurstPos.value[s].set(pos[0], pos[1], pos[2]);
        setLinear(this.sparkU.uBurstCol.value[s], rgb);
    }

    clearBursts() {
        for (const b of this.sparkU.uBurst.value) b.set(-1e3, 0, 1, 1);
    }

    dispose() {
        for (const obj of [this.rain, this.motes, this.sparks]) {
            obj.geometry.dispose();
            obj.material.dispose();
        }
    }
}
