/**
 * Metropolis Infinite Riverfront Holographic Billboards — 1 GPU-wrapped draw call.
 *
 * Wraps cleanly along both winding riverbanks, automatically clearing bridge decks,
 * maglev viaduct, and Peninsula Citadels, and scaling visibility with district heat!
 */
import { THREE, GLSL_NOISE, GLSL_COMMON, blankTexture } from './glsl.js';
import { BEHIND, BRIDGE_SPACING, CITADEL_OFFSET, CITADEL_BANK_X } from './world.js';

const SLOTS = 28;
const SPACING = 21.0;

const VERT = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
attribute vec2 aSlot;        // x = side (-1 West / +1 East), y = slot (0..27)
uniform float uBoardGain;

varying vec2 vUv;
varying vec3 vWorldPos;
varying float vSeed, vKind, vTau, vVis;

void main() {
    float side = aSlot.x;
    float slot = aSlot.y;

    float k0 = floor((uTravel - ${BEHIND.toFixed(1)}) / ${SPACING.toFixed(1)}) + 1.0;
    float worldIdx = slot + floor((k0 - slot + ${(SLOTS - 1).toFixed(1)}) / ${SLOTS.toFixed(1)}) * ${SLOTS.toFixed(1)};
    float wz = worldIdx * ${SPACING.toFixed(1)};
    float cz = uTravel - wz;
    float tau = tauOfWorldZ(wz);

    vec2 bid = vec2(side * 11.3, worldIdx * 1.73);
    float seed = floor(hash21(bid) * 2048.0) / 2048.0;
    float seed2 = hash21(bid + 31.7);

    float bMod = abs(fract(wz / ${BRIDGE_SPACING.toFixed(1)} + 0.5) - 0.5) * ${BRIDGE_SPACING.toFixed(1)};
    float clearBridge = step(22.0, bMod);
    float kCit = floor((wz - ${CITADEL_OFFSET.toFixed(1)}) / ${BRIDGE_SPACING.toFixed(1)} + 0.5);
    float citZ = kCit * ${BRIDGE_SPACING.toFixed(1)} + ${CITADEL_OFFSET.toFixed(1)};
    float clearCit = step(28.0, abs(wz - citZ));

    float heat = mix(uHeat, palB(tau).a, uScored);
    float show = step(1.0 - clamp(0.68 * uBoardGain * (0.4 + 0.7 * heat), 0.0, 0.92), seed) * clearBridge * clearCit;
    float horizonFade = smoothstep(-420.0, -260.0, cz) * smoothstep(85.0, 35.0, cz);

    float isTall = step(0.45, seed2);
    float bw = mix(7.5, 3.0, isTall);
    float bh = mix(4.6, 11.2, isTall);
    float rx = riverX(wz);
    float slope = riverSlope(wz);
    float xPos = rx + side * (side > 0.0 ? 42.5 : 34.0);
    float yPos = 15.0 + 26.0 * seed2 * (0.5 + 0.5 * heat);

    float yaw = atan(slope, 1.0) + (side > 0.0 ? -1.5707963 : 1.5707963);
    vec3 local = vec3(position.x * bw, position.y * bh, 0.0) * show;
    float cy = cos(yaw), sy = sin(yaw);
    vec3 rot = vec3(local.x * cy + local.z * sy, local.y, -local.x * sy + local.z * cy);
    vec3 worldPos = vec3(xPos, yPos, cz) + rot;

    vWorldPos = worldPos;
    vUv = uv;
    vSeed = seed;
    vKind = floor(fract(seed2 * 7.3) * 5.0);
    vTau = tau;
    vVis = show * horizonFade * uBoardGain;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
uniform sampler2D uCover;
uniform float uHasCover;
varying vec2 vUv;
varying vec3 vWorldPos;
varying float vSeed, vKind, vTau, vVis;

void main() {
    if (vVis < 0.02) discard;
    float kind = floor(vKind + 0.5);
    float blk = blackoutMask(vTau);

    vec4 pa = mix(vec4(uPalA, 0.5), palA(vTau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(vTau), uScored);
    vec4 pc = mix(vec4(uPalC, uBuild), palC(vTau), uScored);
    vec3 colA = mix(pa.rgb, pb.rgb, step(0.5, vSeed));
    vec3 colB = mix(pb.rgb, pc.rgb, step(0.5, fract(vSeed * 3.7)));

    vec2 edge = min(vUv, 1.0 - vUv);
    float border = smoothstep(0.045, 0.012, min(edge.x, edge.y));
    float scan = 0.82 + 0.18 * sin(vUv.y * 92.0 - uNow * 6.5);
    float flicker = 0.88 + 0.12 * step(0.06, hash11(floor(uNow * 14.0) + vSeed * 91.0));

    vec3 art = vec3(0.0);
    if (kind < 0.5) {
        float bx = floor(vUv.x * 8.0);
        float bf = fract(vUv.x * 8.0);
        float barGap = step(0.16, bf) * step(bf, 0.84);
        float lvl = mix(uSub, uHigh, bx / 7.0) * 0.55 + 0.35 * (0.5 + 0.5 * sin(uBeat * 3.14159 + bx * 1.1 + vSeed * 10.0)) + 0.35 * uKick;
        float seg = step(0.22, fract(vUv.y * 14.0));
        float on = step(vUv.y, clamp(lvl, 0.1, 0.94)) * barGap * seg;
        art = mix(colA, uPalW, vUv.y * 0.6) * on * 1.5;
    } else if (kind < 1.5) {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float ring1 = exp(-pow((r - (0.36 + 0.12 * uKick)) / 0.045, 2.0));
        float ring2 = exp(-pow((r - 0.68) / 0.035, 2.0)) * step(0.25, fract(a / 6.283185 * 6.0 + uBar * 0.5));
        float core = exp(-r * 7.0) * (0.5 + uBass);
        art = colA * (ring1 + core) * 1.45 + colB * ring2 * 1.35;
    } else if (kind < 2.5) {
        float chev = abs(vUv.x - 0.5) * 2.0;
        float wave = fract(vUv.y * 4.0 - uBeat * 0.5 - chev * 0.8);
        float band = smoothstep(0.18, 0.0, abs(wave - 0.5));
        art = mix(colA, colB, vUv.y) * band * (1.05 + 1.0 * uKick);
    } else if (kind < 3.5) {
        vec2 g = vec2(vUv.x * 3.0, vUv.y * 7.0);
        vec2 gid = floor(g);
        vec2 gf = fract(g);
        float h = hash21(gid + floor(vSeed * 100.0 + 0.5));
        float stroke = step(0.2, gf.x) * step(gf.x, 0.8) * step(0.18, gf.y) * step(gf.y, 0.82);
        float cut = step(0.35, abs(gf.x - 0.5) + abs(gf.y - 0.5)) * step(0.3, h);
        float glyph = stroke * (step(0.42, h) - 0.7 * cut);
        float pulse = 0.6 + 0.4 * sin(uBeat * 1.57 + gid.y * 0.9);
        art = mix(colB, uPalW, 0.35) * max(0.0, glyph) * pulse * 1.55;
    } else {
        vec3 cov = toLinear(texture2D(uCover, vUv).rgb);
        vec3 tinted = mix(cov, mix(colA, colB, vUv.y) * 0.85, uHasCover > 0.5 ? 0.3 : 0.85);
        art = tinted * (0.68 + 0.38 * uKick);
    }

    vec3 col = colA * 0.04 + art * scan * 0.78 + mix(colA, uPalW, 0.25) * border * (0.55 + 0.5 * uKick);
    col *= (0.48 + 0.52 * pb.a) * flicker * blk * vVis;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Billboards {
    constructor(globals) {
        this._blank = blankTexture(30, 30, 50, 255);
        this.uniforms = {
            ...globals,
            uBoardGain: { value: 0.92 },
            uCover: { value: this._blank },
            uHasCover: { value: 0 },
        };
        const quad = new THREE.PlaneGeometry(1, 1);
        const geo = this.geometry = new THREE.InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.getAttribute('position'));
        geo.setAttribute('uv', quad.getAttribute('uv'));

        const slots = new Float32Array(SLOTS * 2 * 2);
        let o = 0;
        for (const side of [-1, 1]) {
            for (let i = 0; i < SLOTS; i++) {
                slots[o++] = side;
                slots[o++] = i;
            }
        }
        geo.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slots, 2));
        geo.instanceCount = SLOTS * 2;

        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 16;
    }

    syncCover(citadel) {
        this.uniforms.uCover.value = citadel.ledU.uCover.value;
        this.uniforms.uHasCover.value = citadel.ledU.uHasCover.value;
    }

    dispose() {
        this.uniforms.uCover.value = null;
        this.uniforms.uHasCover.value = 0;
        this._blank.dispose();
        this.geometry.dispose();
        this.material.dispose();
    }
}
