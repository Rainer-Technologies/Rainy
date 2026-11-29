/**
 * Metropolis Selective Waterfront Fountain Plazas.
 *
 * Instead of cluttering the entire river with constant arches, luminous mist
 * fountains appear ONLY at the Waterfront Citadel promenades (one short 70-unit
 * showcase zone per 320-unit district) and ONLY ignite during high-energy
 * choruses & drops — leaving the rest of the mirror river clean, moody, and reflective!
 */
import { THREE, GLSL_COMMON } from './glsl.js';
import { BEHIND, RIVER_HALF_W, BRIDGE_SPACING, CITADEL_OFFSET } from './world.js';

const NOZZLES = 10;              // 10 delicate fountains per Citadel promenade (not all over the river!)
const DISTRICTS = 2;             // active current + upcoming Citadel promenade

const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec2 aJet;             // x = district slot (0..1), y = nozzle idx (0..9)
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;

void main() {
    float dSlot = aJet.x;
    float idx = aJet.y;

    // Anchor exclusively at each Waterfront Peninsula Citadel's embankment!
    float k0 = floor((uTravel - 90.0 - ${CITADEL_OFFSET.toFixed(1)}) / ${BRIDGE_SPACING.toFixed(1)}) + 1.0;
    float k = k0 + dSlot;
    float citZ = k * ${BRIDGE_SPACING.toFixed(1)} + ${CITADEL_OFFSET.toFixed(1)};
    float side = mod(abs(k), 2.0) < 0.5 ? -1.0 : 1.0;

    // 10 nozzles spaced cleanly along a 72-unit promenade in front of the Citadel
    float wz = citZ + (idx - 4.5) * 8.0;
    float cz = uTravel - wz;
    float tau = tauOfWorldZ(wz);

    vec4 pa = mix(vec4(uPalA, 0.5), palA(tau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(tau), uScored);
    float heat = pb.a;

    // Only ignite gracefully during energetic sections (chorus / drop / strong kicks)!
    float showOn = smoothstep(0.54, 0.86, heat) * (0.45 + 0.55 * uRms);
    if (showOn < 0.02) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vAlpha = 0.0; vWorldPos = vec3(0.0); vCol = vec3(0.0); vUv = vec2(0.0);
        return;
    }

    float wave = 0.5 + 0.5 * sin(idx * 0.72 - uBeat * 3.14159);
    float band = mix(uBass, uHigh, idx / 9.0);
    // Tall graceful vertical-leaning mist plumes (NOT giant white arches crossing the whole river!)
    float jetH = (8.0 + 18.0 * wave + 12.0 * band + 9.0 * uKick) * showOn;
    float reachX = 7.5 + 4.5 * wave;

    float s = position.x + 0.5;
    float rx = riverX(wz);
    float x0 = rx + side * ${(RIVER_HALF_W - 1.4).toFixed(1)};
    float x = x0 - side * s * reachX;
    float y = max(-0.5, 4.0 * s * (1.0 - s) * jetH);

    vec3 tang = normalize(vec3(-side * reachX, 4.0 * (1.0 - 2.0 * s) * jetH, 0.001));
    vec3 p0 = vec3(x, y, cz);
    vec3 toCam = normalize(cameraPosition - p0);
    vec3 crossV = normalize(cross(tang, toCam));
    float width = (0.26 + 0.65 * sin(s * 3.14159)) * (0.75 + 0.45 * uKick);
    vec3 worldPos = p0 + crossV * (position.y * width);

    vWorldPos = worldPos;
    vUv = vec2(s, uv.y);
    vCol = mix(pa.rgb, pb.rgb, s);
    float horizonFade = smoothstep(-420.0, -240.0, cz) * smoothstep(95.0, 45.0, cz);
    vAlpha = horizonFade * showOn * (0.42 + 0.45 * uKick) * blackoutMask(tau);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;

void main() {
    if (vAlpha < 0.01) discard;
    float s = vUv.x;
    float across = abs(vUv.y - 0.5) * 2.0;
    float core = exp(-across * across * 14.0);
    float mist = exp(-across * across * 3.2) * 0.4;
    float spray = 0.65 + 0.35 * sin(s * 34.0 - uNow * 20.0);
    float ends = smoothstep(0.0, 0.1, s) * smoothstep(1.0, 0.82, s);
    vec3 col = vCol * (core + mist) * spray * ends * vAlpha;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Fountains {
    constructor(globals) {
        const quad = new THREE.PlaneGeometry(1, 1, 16, 1);
        this.geometry = new THREE.InstancedBufferGeometry();
        this.geometry.index = quad.index;
        this.geometry.setAttribute('position', quad.getAttribute('position'));
        this.geometry.setAttribute('uv', quad.getAttribute('uv'));

        const data = new Float32Array(DISTRICTS * NOZZLES * 2);
        let o = 0;
        for (let d = 0; d < DISTRICTS; d++) {
            for (let i = 0; i < NOZZLES; i++) {
                data[o++] = d;
                data[o++] = i;
            }
        }
        this.geometry.setAttribute('aJet', new THREE.InstancedBufferAttribute(data, 2));
        this.geometry.instanceCount = DISTRICTS * NOZZLES;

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
        this.mesh.renderOrder = 24;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
    }
}
