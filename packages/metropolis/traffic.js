/**
 * Metropolis Infinite River Traffic:
 *  - Mode 0: Glowing Cyberpunk Riverboats / Water-Taxis gliding on the mirror water
 *            leaving shimmering luminous neon wakes!
 *  - Mode 1: Winding embankment avenue cars along both riverbanks
 *  - Mode 2: Multi-altitude flying aerial spinners curving across the endless skyline!
 */
import { THREE, GLSL_COMMON } from './glsl.js';
import { FAR, BEHIND, RIVER_HALF_W, createRng } from './world.js';

const COUNTS = [380, 240, 120];
const SPAN = FAR + BEHIND;

const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aCar;        // x = seed0 0..1, y = phase 0..1, z = speed/dir, w = mode (0=boat, 1=bank, 2=aerial)
uniform float uTraffic;
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha, vIsBoat;

void main() {
    float mode = aCar.w;
    float dir = aCar.z >= 0.0 ? 1.0 : -1.0;
    float spd = abs(aCar.z) * (0.85 + 0.55 * uHeat + 0.45 * uBuild);

    vec3 center, tangent;
    float trailLen, trailW;
    vec3 col;
    vIsBoat = 0.0;

    if (mode < 0.5) {
        // 0: Glowing Cyberpunk Riverboats gliding on the dark mirror water with V-shaped wakes!
        vIsBoat = 1.0;
        float cz = mod(aCar.y * ${SPAN.toFixed(1)} + (uTravel + dir * uT * spd * 18.0), ${SPAN.toFixed(1)}) - ${FAR.toFixed(1)};
        float wz = worldZOf(cz);
        float laneX = (aCar.x - 0.5) * ${(RIVER_HALF_W * 1.45).toFixed(1)};
        float x = riverX(wz) + laneX;
        float slope = riverSlope(wz);
        center = vec3(x, -0.85, cz);
        tangent = normalize(vec3(slope * dir, 0.0, -dir));
        trailLen = 9.0 + 7.0 * uHeat;
        trailW = 1.15;
        col = dir > 0.0 ? mix(uPalA, uPalW, 0.45) : mix(uPalC, uPalB, 0.4);
    } else if (mode < 1.5) {
        // 1: Winding riverbank promenade cars along both sides of the river
        float side = aCar.x < 0.5 ? -1.0 : 1.0;
        float cz = mod(aCar.y * ${SPAN.toFixed(1)} + (uTravel + dir * uT * spd * 34.0), ${SPAN.toFixed(1)}) - ${FAR.toFixed(1)};
        float wz = worldZOf(cz);
        float slope = riverSlope(wz);
        float bankOff = side > 0.0 ? 31.8 : 29.8;
        float x = riverX(wz) + side * (bankOff + 1.4 * fract(aCar.x * 7.1));
        center = vec3(x, 0.72, cz);
        tangent = normalize(vec3(slope * dir, 0.0, -dir));
        trailLen = 4.5 + 6.5 * uHeat + 3.5 * uKick;
        trailW = 0.24;
        col = dir > 0.0 ? mix(vec3(1.0, 0.88, 0.65), uPalW, 0.32) : mix(vec3(1.0, 0.1, 0.15), uPalB, 0.28);
    } else {
        // 2: Curved 3D Aerial Flying Spinners weaving high above the river & skyscrapers!
        float tier = floor(fract(aCar.x * 5.3) * 3.0);
        float cz = mod(aCar.y * ${SPAN.toFixed(1)} + (uTravel + dir * uT * spd * 44.0), ${SPAN.toFixed(1)}) - ${FAR.toFixed(1)};
        float wz = worldZOf(cz);
        float x = riverX(wz) + (aCar.x - 0.5) * 320.0 + sin(uT * 0.35 + aCar.y * 20.0) * 14.0;
        float y = 34.0 + tier * 20.0 + sin(wz * 0.02 + aCar.y * 12.0) * 5.0;
        center = vec3(x, y, cz);
        tangent = normalize(vec3(riverSlope(wz) * dir, 0.0, -dir));
        trailLen = 11.0 + 16.0 * uHeat + 10.0 * uBuild;
        trailW = 0.28;
        col = dir > 0.0 ? mix(uPalA, uPalW, 0.4) : mix(uPalB, vec3(1.0, 0.2, 0.35), 0.45);
    }

    vec3 mid = center - tangent * (position.x * trailLen);
    vec3 sideVec;
    if (vIsBoat > 0.5) {
        // Boats & wakes lie flat across the horizontal water surface!
        sideVec = normalize(cross(tangent, vec3(0.0, 1.0, 0.0)));
    } else {
        sideVec = normalize(cross(tangent, normalize(cameraPosition - mid)));
    }
    vec3 p = mid + sideVec * (position.y * trailW);

    vWorldPos = p;
    vUv = uv;
    vCol = col;
    float wzP = worldZOf(p.z);
    float fade = smoothstep(-${FAR.toFixed(1)}, -320.0, p.z) * smoothstep(${BEHIND.toFixed(1)}, 45.0, p.z);
    float vis = step(fract(aCar.x * 3.7), clamp(uTraffic * (0.45 + 0.65 * uHeat), 0.22, 1.0));
    vAlpha = fade * vis * (0.65 + 0.55 * uHeat + 0.4 * uKick) * blackoutMask(tauOfWorldZ(wzP));

    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha, vIsBoat;

void main() {
    if (vAlpha < 0.01) discard;
    float across = abs(vUv.y - 0.5) * 2.0;
    if (vIsBoat > 0.5) {
        // Luminous cyber-boat prow + V-shaped neon water wake spreading behind it!
        float prow = exp(-pow(vUv.x * 12.0, 2.0)) * exp(-across * across * 24.0) * 2.6;
        float wakeEdge = abs(across - vUv.x * 0.85);
        float vWake = exp(-wakeEdge * wakeEdge * 38.0) * pow(1.0 - vUv.x, 1.35) * 0.95;
        vec3 col = mix(vCol, vec3(1.0), prow * 0.45) * (prow + vWake) * vAlpha;
        gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
        return;
    }
    float core = exp(-across * across * 14.0);
    float head = exp(-pow(vUv.x * 9.0, 2.0)) * 2.6;
    float tail = pow(1.0 - vUv.x, 1.8) * 0.85;
    vec3 col = mix(vCol, vec3(1.0), head * 0.38) * core * (head + tail) * vAlpha;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Traffic {
    constructor(globals) {
        this.uniforms = { ...globals, uTraffic: { value: 1.0 } };
        const quad = new THREE.PlaneGeometry(1, 1);
        this.geometry = new THREE.InstancedBufferGeometry();
        this.geometry.index = quad.index;
        this.geometry.setAttribute('position', quad.getAttribute('position'));
        this.geometry.setAttribute('uv', quad.getAttribute('uv'));
        this._data = new Float32Array(COUNTS[0] * 4);
        this._attr = new THREE.InstancedBufferAttribute(this._data, 4);
        this.geometry.setAttribute('aCar', this._attr);
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 25;
        this.tier = -1;
        this.setQuality(0);
    }

    setQuality(tier) {
        if (tier === this.tier) return;
        this.tier = tier;
        const n = COUNTS[tier] || COUNTS[2];
        const rand = createRng(9021123);
        const data = this._data;
        for (let i = 0; i < n; i++) {
            const frac = i / n;
            const mode = frac < 0.24 ? 0 : (frac < 0.56 ? 1 : 2);
            const dir = rand() < 0.5 ? 1 : -1;
            const spd = (0.55 + 0.85 * rand()) * dir;
            const o = i * 4;
            data[o] = rand();
            data[o + 1] = rand();
            data[o + 2] = spd;
            data[o + 3] = mode;
        }
        this._attr.needsUpdate = true;
        this.geometry.instanceCount = n;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
    }
}
