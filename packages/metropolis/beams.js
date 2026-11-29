/**
 * Metropolis Architectural Searchlights & Citadel Laser Canopy.
 *
 * ZERO floating mid-air beams: every single laser and searchlight originates
 * strictly from the real physical 3D album-cover Citadel towers ahead of the camera:
 *  - `c.crown`  (y = 114): summit observatory halo — primary 360° sky laser fans & crowns
 *  - `c.collar` (y = 66):  upper album-cover LED screen ring — secondary upward accent rays
 *  - `c.spire`  (y = 155): apex antenna tip — cathedral sky beacon & build-up charge cone
 *  - `pylons`   (y = 62):  only used during build-up (`spireCharge`) to lock visibly onto
 *                          the nearest Citadel crown ahead of the camera
 */
import { TAU, clamp, lerp, smooth, altBeat } from '@rainy/lightshow';
import { THREE, GLSL_COMMON, setLinear } from './glsl.js';

export const MAX_BEAMS = 80;

const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aA;     // origin (camera-relative world space), length
attribute vec4 aB;     // direction (unit), width
attribute vec4 aC;     // linear colour, alpha
varying float vAcross, vAlong, vAlpha;
varying vec3 vCol;

void main() {
    float along = position.y * 0.5 + 0.5;
    vec3 c = aA.xyz + aB.xyz * (along * aA.w);
    vec3 side = normalize(cross(aB.xyz, normalize(cameraPosition - c)));
    vec3 p = c + side * position.x * aB.w * (1.0 + 2.4 * along);
    vAcross = position.x;
    vAlong = along;
    vAlpha = aC.a;
    vCol = aC.rgb;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
varying float vAcross, vAlong, vAlpha;
varying vec3 vCol;

void main() {
    float x = vAcross * vAcross;
    float core = exp(-x * 20.0);
    float body = exp(-x * 3.0) * 0.32;
    float fade = pow(1.0 - vAlong, 1.35) * smoothstep(0.0, 0.015, vAlong);
    vec3 col = mix(vCol, vec3(1.0), core * 0.42) * (core + body) * fade * vAlpha;
    gl_FragColor = vec4(col * uDim, 1.0);
}`;

const norm = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
};

/** Slow nocturnal searchlights sweeping skyward from the album-cover Citadel towers. */
function harborSearch(F, P, o, out) {
    const slow = F.t * 0.22, br = 0.55 + 0.45 * F.bands.harm;
    o.citadels.forEach((c, ci) => {
        for (let i = 0; i < 4; i++) {
            const yaw = (i / 4) * TAU + slow * (ci % 2 ? -0.6 : 0.6) + ci;
            const pitch = 0.72 + 0.24 * Math.sin(slow * 0.8 + i * 1.5);
            out.push({
                o: c.crown,
                d: norm(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)),
                len: 320, w: 1.7, c: i % 2 ? P.b : P.a, a: 0.16 * br,
            });
        }
        // Subtle twin searchlights rising from the top edge of the album-cover LED ring
        for (let i = 0; i < 2; i++) {
            const yaw = slow * 0.45 + i * Math.PI + ci * 1.2;
            out.push({
                o: c.collar,
                d: norm(Math.cos(yaw) * 0.42, 0.91, Math.sin(yaw) * 0.42),
                len: 240, w: 1.35, c: i % 2 ? P.a : P.b, a: 0.11 * br,
            });
        }
    });
}

/** Synchronized sweeps fanning upward from the album-cover Citadel crowns & cover collars. */
function ringSweep(F, P, o, out) {
    const k = F.pulse.k, dir = o.variant % 2 ? -1 : 1;
    o.citadels.forEach((c, ci) => {
        const n = 6;
        const rot = dir * (TAU * F.bar / 4) * (ci % 2 ? -1 : 1);
        for (let i = 0; i < n; i++) {
            const a = rot + (i / n) * TAU;
            const pitch = 0.52 + 0.26 * Math.sin(TAU * F.bar / 2 + i);
            out.push({
                o: c.crown,
                d: norm(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch)),
                len: 300, w: 0.75 + 0.25 * F.bands.bass, c: i % 2 ? P.a : P.b,
                a: (0.16 + 0.3 * k) * (0.6 + 0.4 * F.bands.rms),
            });
        }
        for (let i = 0; i < 4; i++) {
            const a = -rot * 0.7 + (i / 4) * TAU;
            const pitch = 0.62 + 0.22 * Math.cos(TAU * F.bar / 2 + i);
            out.push({
                o: c.collar,
                d: norm(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch)),
                len: 220, w: 0.58, c: i % 2 ? P.b : P.c, a: 0.12 + 0.22 * k,
            });
        }
    });
}

/** Radiant laser crown erupting 360° directly from the album-cover Citadel summits! */
function citadelCrown(F, P, o, out) {
    const k = F.pulse.k, dir = o.variant % 2 ? -1 : 1;
    const n = o.I > 0.65 ? 10 : 8;
    const spread = 0.42 + 0.34 * F.bands.bass;
    const rot = dir * TAU * F.bar / 4;
    o.citadels.forEach((c, ci) => {
        const spin = rot * (ci % 2 ? -1 : 1);
        for (let i = 0; i < n; i++) {
            const a = spin + (i / n) * TAU;
            out.push({
                o: c.crown,
                d: norm(Math.cos(a) * spread, Math.max(0.45, Math.cos(spread * 0.7)), Math.sin(a) * spread),
                len: 320, w: 0.82, c: i % 2 ? P.a : P.c, a: 0.22 + 0.32 * k,
            });
        }
        // Counter-rotating upward fan right off the album-cover LED screen collar
        for (let i = 0; i < 4; i++) {
            const a = -spin + (i / 4) * TAU;
            out.push({
                o: c.collar,
                d: norm(Math.cos(a) * 0.55, 0.84, Math.sin(a) * 0.55),
                len: 230, w: 0.56, c: i % 2 ? P.b : P.a, a: 0.14 + 0.22 * k,
            });
        }
    });
}

/** Build-up spire charge: Citadel locks an intensifying laser cone upward while nearby bridge pylons feed it! */
function spireCharge(F, P, o, out) {
    const p = clamp(F.buildProgress, 0, 1);
    const main = o.citadels[0];
    if (!main) return;
    // Nearby visible bridge pylons fire converging charge lines directly onto the Citadel crown
    o.pylons.slice(0, 4).forEach((py, i) => {
        const dx = main.crown[0] - py[0], dy = lerp(main.crown[1] + 45, main.crown[1], p) - py[1], dz = main.crown[2] - py[2];
        const len = Math.hypot(dx, dy, dz) || 1;
        out.push({
            o: py,
            d: norm(dx, dy, dz),
            len, w: lerp(0.75, 0.36, p), c: i % 3 ? P.a : P.w, a: 0.14 + 0.42 * p,
        });
    });
    // Citadel crown tightens a spinning laser vortex cone straight up into the storm clouds
    const n = 8;
    const cone = lerp(0.72, 0.08, p);
    for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + F.t * (0.6 + 2.0 * p);
        out.push({
            o: main.crown,
            d: norm(Math.cos(a) * cone, 1.0, Math.sin(a) * cone),
            len: 320, w: lerp(0.8, 0.42, p), c: i % 2 ? P.a : P.w, a: 0.2 + 0.48 * p,
        });
    }
    // Spire apex fires a razor charge beam straight up
    out.push({
        o: main.spire,
        d: [0, 1, 0],
        len: 300, w: lerp(0.5, 1.4, p), c: P.w, a: 0.25 + 0.55 * p,
    });
}

/** Drop overdrive dome: spinning multi-ring sky laser canopies erupting from the album-cover Citadel towers! */
function overdriveDome(F, P, o, out) {
    const k = F.pulse.k, s = altBeat(F.beat), dir = o.variant % 2 ? -1 : 1;
    const n = o.I > 0.65 ? 12 : 8;
    const rot = dir * TAU * F.bar / 2;
    o.citadels.forEach((c, ci) => {
        const spin = rot * (ci % 2 ? -1 : 1);
        for (let i = 0; i < n; i++) {
            const a = spin + (i / n) * TAU;
            // Strictly skyward pitch (0.20..0.64 rad) so beams crown the sky and never stab downward
            const pitch = 0.42 + 0.22 * Math.sin(TAU * F.beat / 2 + i);
            out.push({
                o: c.crown,
                d: norm(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch)),
                len: 340, w: 0.78, c: i % 3 === 0 ? P.w : (i % 2 ? P.a : P.b), a: 0.22 + 0.34 * k,
            });
        }
        // Secondary rhythmic crown erupting upward from the album-cover screen collar
        for (let i = 0; i < 6; i++) {
            const a = -spin * 0.8 + (i / 6) * TAU + s * 0.35;
            const pitch = 0.58 + 0.18 * Math.cos(TAU * F.beat / 2 + i);
            out.push({
                o: c.collar,
                d: norm(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch)),
                len: 240, w: 0.58, c: i % 2 ? P.b : P.c, a: 0.15 + 0.26 * k,
            });
        }
    });
}

/** Breakdown: calm vertical cathedral pillars rising straight from the album-cover Citadel summits. */
function cathedralPillars(F, P, o, out) {
    const harm = F.bands.harm;
    o.citadels.forEach((c, i) => {
        out.push({
            o: c.crown,
            d: norm(0.03 * Math.sin(F.t * 0.25 + i), 1, 0.03 * Math.cos(F.t * 0.21 + i)),
            len: 320, w: 2.5, c: i % 2 ? P.b : P.a, a: 0.14 + 0.16 * harm,
        });
        out.push({
            o: c.spire,
            d: [0, 1, 0],
            len: 280, w: 1.2, c: P.w, a: 0.1 + 0.12 * harm,
        });
    });
}

export const PATTERNS = { harborSearch, ringSweep, citadelCrown, spireCharge, overdriveDome, cathedralPillars };

const TABLE = {
    edm:        { intro: ['harborSearch'], verse: ['ringSweep', 'citadelCrown'], build: ['spireCharge'], chorus: ['citadelCrown', 'overdriveDome'], drop: ['overdriveDome', 'citadelCrown'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    pop:        { intro: ['harborSearch'], verse: ['ringSweep', 'harborSearch'], build: ['spireCharge'], chorus: ['citadelCrown', 'ringSweep'], drop: ['overdriveDome', 'citadelCrown'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    rock:       { intro: ['harborSearch'], verse: ['ringSweep', 'citadelCrown'], build: ['spireCharge'], chorus: ['overdriveDome', 'ringSweep'], drop: ['overdriveDome'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    hiphop:     { intro: ['harborSearch'], verse: ['ringSweep'], build: ['spireCharge'], chorus: ['citadelCrown', 'ringSweep'], drop: ['overdriveDome', 'citadelCrown'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    latin:      { intro: ['harborSearch'], verse: ['ringSweep', 'citadelCrown'], build: ['spireCharge'], chorus: ['citadelCrown', 'overdriveDome'], drop: ['overdriveDome', 'citadelCrown'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    chill:      { intro: ['harborSearch'], verse: ['harborSearch', 'cathedralPillars'], build: ['ringSweep'], chorus: ['ringSweep', 'cathedralPillars'], drop: ['ringSweep'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
    orchestral: { intro: ['cathedralPillars'], verse: ['harborSearch'], build: ['spireCharge'], chorus: ['citadelCrown', 'harborSearch'], drop: ['citadelCrown'], breakdown: ['cathedralPillars'], outro: ['harborSearch'] },
};
const CALMER = { overdriveDome: 'citadelCrown', spireCharge: 'ringSweep', citadelCrown: 'ringSweep' };

function pickPattern(genre, label, phrase, I) {
    const g = TABLE[genre] || TABLE.pop;
    let list = g[label] || g.verse;
    if (I > 0.85 && label === 'chorus') list = g.drop;
    let name = list[phrase % list.length];
    if (I < 0.35 && CALMER[name]) name = CALMER[name];
    return name;
}

export class Beams {
    constructor(globals) {
        const quad = new THREE.PlaneGeometry(2, 2);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.getAttribute('position'));
        this.a = new Float32Array(MAX_BEAMS * 4);
        this.b = new Float32Array(MAX_BEAMS * 4);
        this.c = new Float32Array(MAX_BEAMS * 4);
        this.attrs = [this.a, this.b, this.c].map((arr, i) => {
            const attr = new THREE.InstancedBufferAttribute(arr, 4);
            attr.setUsage(THREE.DynamicDrawUsage);
            geo.setAttribute(['aA', 'aB', 'aC'][i], attr);
            return attr;
        });
        geo.instanceCount = 0;
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: { ...globals },
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 30;
        this.count = 0;
        this._col = new THREE.Vector3();
        this.reset();
    }

    reset() {
        this.key = '';
        this.cur = null;
        this.prev = null;
        this.mixStart = 0;
        this.mixDur = 0;
    }

    /**
     * @param {object} S
     * @param {{ on: boolean, amount: number, citadels: number[][], pylons: number[][], extra?: object[] }} o
     */
    update(S, o) {
        const F = S.F, P = S.palette;
        this.count = 0;
        if (o.on) {
            const sec = F.section || { label: 'verse', idx: 0 };
            const genre = (F.profile && F.profile.genre) || 'pop';
            const name = pickPattern(genre, sec.label, S.phrase, S.I);
            const key = `${name}:${sec.idx}:${S.phrase}`;
            if (key !== this.key) {
                const sectionChanged = !this.cur || this.key.split(':')[1] !== String(sec.idx);
                this.prev = this.cur;
                this.cur = { name, variant: sec.idx + S.phrase };
                this.key = key;
                this.mixStart = F.t;
                if (F.jumped || !this.prev) this.mixDur = 0;
                else if (sec.label === 'drop' && sectionChanged) this.mixDur = 0.05;
                else this.mixDur = (sectionChanged ? 1 : 2) * (F.period || 0.5);
            }
            let mix = this.mixDur > 0 ? clamp((F.t - this.mixStart) / this.mixDur, 0, 1) : 1;
            if (F.t < this.mixStart) mix = 1;
            mix = smooth(mix);
            const blk = 1 - 0.9 * (F.stopDepth || 0);
            const boost = (1 + 0.6 * S.burstAmt) * o.amount * blk;
            const opts = { I: S.I, genre, citadels: o.citadels || [], pylons: o.pylons || [] };
            const list = [];
            PATTERNS[this.cur.name](F, P, { ...opts, variant: this.cur.variant }, list);
            this._push(list, mix * boost);
            if (mix < 1 && this.prev) {
                list.length = 0;
                PATTERNS[this.prev.name](F, P, { ...opts, variant: this.prev.variant }, list);
                this._push(list, (1 - mix) * boost);
            } else this.prev = null;
        }
        if (o.extra) this._push(o.extra, 1);
        this.mesh.geometry.instanceCount = this.count;
        for (const attr of this.attrs) attr.needsUpdate = true;
    }

    _push(list, k) {
        for (const beam of list) {
            const alpha = beam.a * k;
            if (alpha < 0.01 || this.count >= MAX_BEAMS) continue;
            const o = this.count++ * 4;
            const col = setLinear(this._col, beam.c);
            const A = this.a, B = this.b, C = this.c;
            A[o] = beam.o[0]; A[o + 1] = beam.o[1]; A[o + 2] = beam.o[2]; A[o + 3] = beam.len;
            B[o] = beam.d[0]; B[o + 1] = beam.d[1]; B[o + 2] = beam.d[2]; B[o + 3] = beam.w;
            C[o] = col.x; C[o + 1] = col.y; C[o + 2] = col.z; C[o + 3] = alpha;
        }
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
