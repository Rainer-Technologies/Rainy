/**
 * Metropolis Infinite River Infrastructure — 100% collision-free architectural spacing:
 *
 *  1. Two active Cable-Stayed Harp Bridges wrapping every BRIDGE_SPACING (320 units)
 *     at worldZ = k * 320 (strictly 160 units away from every Peninsula Citadel!):
 *     - Deck elevated to y = 16.5 so low river drones swoop cleanly UNDERNEATH!
 *     - Twin A-frame pylons at x = riverX ± 29.5 (strictly inside the East maglev at +36.5!)
 *  2. Infinite GPU-curved Elevated Maglev Viaduct curving smoothly along the East
 *     embankment (x = riverX(wz) + 36.5, y = 22.0) with 8 glowing express trains!
 */
import { THREE, GLSL_COMMON } from './glsl.js';
import { FAR, BEHIND, RIVER_HALF_W, BRIDGE_SPACING, bridgeWorldZ, riverCenterX } from './world.js';

const DECK_Y = 16.5;
const PYLON_X = RIVER_HALF_W + 3.5; // 29.5 (clear of water ±26 and East maglev +36.5!)
const MAGLEV_X = 36.5;
const MAGLEV_Y = 22.0;

function appendBox(out, cx, cy, cz, sx, sy, sz, kind) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
    const q = (a, b, c, d, nx, ny, nz) => {
        const vs = [a, b, c, a, c, d];
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
        for (let i = 0; i < 6; i++) {
            out.pos.push(vs[i][0], vs[i][1], vs[i][2]);
            out.nrm.push(nx, ny, nz);
            out.uv.push(uvs[i][0], uvs[i][1]);
            out.kind.push(kind);
        }
    };
    q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1);
    q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1);
    q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0);
    q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0);
    q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0);
    q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0);
}

/** Append a sloped/ramped road deck segment from (x0, y0) to (x1, y1) with thickness h and width w along Z. */
function appendRamp(out, x0, y0, x1, y1, h, w, kind) {
    const hz = w * 0.5;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const ny = dx / len, nx = -dy / len; // upward normal of top deck
    const q = (a, b, c, d, nnx, nny, nnz) => {
        const vs = [a, b, c, a, c, d];
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
        for (let i = 0; i < 6; i++) {
            out.pos.push(vs[i][0], vs[i][1], vs[i][2]);
            out.nrm.push(nnx, nny, nnz);
            out.uv.push(uvs[i][0], uvs[i][1]);
            out.kind.push(kind);
        }
    };
    const t0L = [x0, y0, -hz], t0R = [x0, y0, hz];
    const t1L = [x1, y1, -hz], t1R = [x1, y1, hz];
    const b0L = [x0, y0 - h, -hz], b0R = [x0, y0 - h, hz];
    const b1L = [x1, y1 - h, -hz], b1R = [x1, y1 - h, hz];
    // Top roadway
    q(t0R, t1R, t1L, t0L, nx, ny, 0);
    // Underside
    q(b0L, b1L, b1R, b0R, -nx, -ny, 0);
    // +Z side parapet
    q(b0R, b1R, t1R, t0R, 0, 0, 1);
    // -Z side parapet
    q(b1L, b0L, t0L, t1L, 0, 0, -1);
}

/** Single reusable Cable-Stayed River Bridge mesh with grounded sloped approach ramps & viaduct piers! */
function buildBridgeGeometry() {
    const out = { pos: [], nrm: [], uv: [], kind: [] };
    const flatHalf = PYLON_X + 6;       // flat elevated span over water & towers: -35.5 .. +35.5
    const rampEnd = 112;                // smooth architectural approach ramps reaching y = 0.0 on BOTH banks!
    const deckW = 13.5, deckH = 1.5;

    // 1. Flat central river span at y = 16.5 (kind = 0)
    appendBox(out, 0, DECK_Y, 0, flatHalf * 2, deckH, deckW, 0);

    // 2. Smooth multi-segment S-curved approach ramps descending cleanly to ground y = 0.05 on BOTH sides!
    const rampSegs = 6;
    for (const side of [-1, 1]) {
        for (let i = 0; i < rampSegs; i++) {
            const t0 = i / rampSegs, t1 = (i + 1) / rampSegs;
            // Smoothstep profile so the ramp joins the flat bridge AND the ground road tangentially!
            const s0 = t0 * t0 * (3 - 2 * t0), s1 = t1 * t1 * (3 - 2 * t1);
            const x0 = side * (flatHalf + t0 * (rampEnd - flatHalf));
            const x1 = side * (flatHalf + t1 * (rampEnd - flatHalf));
            const y0 = DECK_Y * (1 - s0) + 0.05;
            const y1 = DECK_Y * (1 - s1) + 0.05;
            if (side > 0) appendRamp(out, x0, y0, x1, y1, deckH, deckW, 0);
            else appendRamp(out, x1, y1, x0, y0, deckH, deckW, 0);
        }
        // Solid ground-anchored viaduct support piers under each approach ramp (kind = 2 = dark pier)
        for (const px of [52, 72, 92]) {
            const t = (px - flatHalf) / (rampEnd - flatHalf);
            const s = t * t * (3 - 2 * t);
            const py = DECK_Y * (1 - s);
            if (py > 2.0) {
                appendBox(out, side * px, py * 0.5 - 0.5, -4.6, 2.2, py, 2.2, 2);
                appendBox(out, side * px, py * 0.5 - 0.5,  4.6, 2.2, py, 2.2, 2);
                appendBox(out, side * px, py - 1.4, 0, 2.2, 1.4, 11.4, 2);
            }
        }
    }

    // 3. Twin tall A-frame bridge towers anchored deeply into concrete embankment foundations (y = -2 .. 64)
    for (const side of [-1, 1]) {
        const px = side * PYLON_X;
        // Heavy embankment abutment foundation pedestal sitting solidly on the riverbank
        appendBox(out, px, 2.5, 0, 6.2, 7.5, 19.5, 2);
        appendBox(out, px, 32, -7.2, 2.5, 66, 2.2, 1);
        appendBox(out, px, 32,  7.2, 2.5, 66, 2.2, 1);
        appendBox(out, px, 56,  0.0, 2.2, 2.2, 16.2, 1);
        appendBox(out, px, 34,  0.0, 2.0, 1.8, 15.8, 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
    geo.setAttribute('aKind', new THREE.Float32BufferAttribute(out.kind, 1));
    return geo;
}

/** Harp suspension cables for one bridge centered at local (0, 0, 0). */
function buildBridgeCables() {
    const pos = [], phase = [];
    const n = 8;
    const flatHalf = PYLON_X + 6;
    const rampEnd = 112;
    const rampY = (absX) => {
        if (absX <= flatHalf) return DECK_Y;
        const t = Math.min(1, (absX - flatHalf) / (rampEnd - flatHalf));
        const s = t * t * (3 - 2 * t);
        return DECK_Y * (1 - s) + 0.05;
    };
    for (const bank of [-1, 1]) {
        const px = bank * PYLON_X;
        for (const side of [-1, 1]) {
            for (let c = 1; c <= n; c++) {
                const t = c / n;
                const topY = 62 - t * 14;
                const deckX = px - bank * (3.5 + t * (PYLON_X - 4));
                pos.push(px, topY, side * 7.2, deckX, DECK_Y + 0.7, side * 6.5);
                phase.push(t, t);
                const backX = px + bank * (4.0 + t * 22);
                pos.push(px, topY, side * 7.2, backX, rampY(Math.abs(backX)) + 0.4, side * 6.5);
                phase.push(t, t);
            }
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    return geo;
}

const BRIDGE_VERT = /* glsl */`
attribute float aKind;
varying vec3 vWorldPos, vNormal;
varying vec2 vUv;
varying float vKind;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = mat3(modelMatrix) * normal;
    vUv = uv;
    vKind = aKind;
    gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BRIDGE_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vWorldPos, vNormal;
varying vec2 vUv;
varying float vKind;

void main() {
    float wz = worldZOf(vWorldPos.z);
    float tau = tauOfWorldZ(wz);
    float rad = length(vec2(vWorldPos.x - riverX(uTravel), vWorldPos.z));
    float kickW = radialKickWave(rad);
    float shock = radialDropShock(rad);
    float blk = blackoutMask(tau);
    vec4 pa = mix(vec4(uPalA, 0.5), palA(tau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(tau), uScored);

    vec3 base = uDeep * 0.024 + vec3(0.007, 0.009, 0.015);
    vec3 glow = vec3(0.0);
    if (vKind < 0.5) {
        // Illuminated bridge deck + underside neon guide strip (gorgeous when flying UNDERNEATH!)
        float rail = smoothstep(0.09, 0.0, min(vUv.y, 1.0 - vUv.y));
        glow = mix(pa.rgb, uPalW, 0.28) * rail * (0.65 + 0.65 * uKick + 0.5 * pb.a + 1.2 * kickW);
        if (vNormal.y > 0.5) {
            float dash = step(0.45, fract(vWorldPos.x * 0.14)) * exp(-pow((vUv.y - 0.5) * 16.0, 2.0));
            glow += uPalW * dash * 0.45;
        } else if (vNormal.y < -0.5) {
            float underRib = exp(-pow((vUv.y - 0.5) * 10.0, 2.0));
            glow += mix(pb.rgb, pa.rgb, 0.5) * underRib * (0.55 + 0.55 * uKick);
        }
    } else if (vKind < 1.5) {
        float edge = smoothstep(0.14, 0.0, min(vUv.x, 1.0 - vUv.x));
        float tip = smoothstep(59.0, 63.5, vWorldPos.y);
        glow = mix(pb.rgb, pa.rgb, 0.4) * edge * (0.45 + 0.7 * pb.a + 0.9 * kickW + 1.4 * shock);
        vec3 col = base + glow * blk + vec3(1.0, 0.08, 0.05) * tip * (1.8 + 1.6 * sin(uNow * 3.5));
        gl_FragColor = vec4(applyBayFog(col * max(uDim, 0.25 * tip), vWorldPos), 1.0);
        return;
    } else {
        // Ground-anchored concrete viaduct piers & riverbank abutment foundations
        float edge = smoothstep(0.12, 0.0, min(vUv.x, 1.0 - vUv.x));
        glow = pa.rgb * edge * (0.16 + 0.28 * pb.a + 0.45 * kickW);
    }
    vec3 col = base + (glow + uPalW * shock * 0.6) * blk;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

const CABLE_VERT = /* glsl */`
attribute float aPhase;
varying vec3 vWorldPos;
varying float vPhase;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vPhase = aPhase;
    gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const CABLE_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vWorldPos;
varying float vPhase;
void main() {
    float wz = worldZOf(vWorldPos.z);
    float tau = tauOfWorldZ(wz);
    float rad = length(vec2(vWorldPos.x - riverX(uTravel), vWorldPos.z));
    float kickW = radialKickWave(rad);
    float shock = radialDropShock(rad);
    vec4 pa = mix(vec4(uPalA, 0.5), palA(tau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(tau), uScored);
    float beatWave = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(vPhase * 6.283185 - uBeat * 3.14159), 2.0);
    vec3 col = mix(pa.rgb, pb.rgb, vPhase) * (0.48 + 0.85 * pb.a * beatWave + 0.85 * uSnare + 1.4 * kickW + 2.0 * shock);
    col *= blackoutMask(tau);
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

// Infinite GPU-curved East Embankment Maglev Track (x = riverX(wz) + 36.5, y = 22.0)!
const MAGLEV_VERT = /* glsl */`
${GLSL_COMMON}
uniform float uSnap;
varying vec3 vWorldPos, vNormal;
varying float vTau;

void main() {
    float camZ = position.z + uSnap;
    float wz = worldZOf(camZ);
    float rx = riverX(wz) + ${MAGLEV_X.toFixed(1)};
    vec3 p = vec3(rx + position.x, ${MAGLEV_Y.toFixed(1)} + position.y, camZ);
    vWorldPos = p;
    vNormal = normal;
    vTau = tauOfWorldZ(wz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const MAGLEV_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec3 vWorldPos, vNormal;
varying float vTau;
void main() {
    float wz = worldZOf(vWorldPos.z);
    float rad = length(vec2(vWorldPos.x - riverX(uTravel), vWorldPos.z));
    float kickW = radialKickWave(rad);
    float shock = radialDropShock(rad);
    vec4 pa = mix(vec4(uPalA, 0.5), palA(vTau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(vTau), uScored);
    float sideGlow = 1.0 - abs(vNormal.y);
    float pulse = 0.55 + 0.45 * sin(wz * 0.08 - uBeat * 3.14159);
    vec3 col = uDeep * 0.025 + mix(pa.rgb, pb.rgb, 0.4) * sideGlow * (0.5 + 0.65 * pb.a + 0.5 * pulse + 1.1 * kickW + 1.6 * shock);
    col *= blackoutMask(vTau);
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

// 8 Animated Glowing Maglev Express Trains gliding seamlessly along the curved East embankment!
const TRAIN_VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aTrain;       // x = zSeed 0..1, y = speed/dir, z = laneOff, w = seed
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;

void main() {
    float dir = aTrain.y >= 0.0 ? 1.0 : -1.0;
    float spd = abs(aTrain.y) * (42.0 + 28.0 * uHeat + 20.0 * uBuild);
    float span = ${(FAR + BEHIND).toFixed(1)};
    float len = 24.0 + 16.0 * uHeat;
    float camHead = mod(aTrain.x * span + (uTravel + dir * uT * spd), span) - ${FAR.toFixed(1)};
    float camZ = camHead - dir * (position.x + 0.5) * len;
    float wz = worldZOf(camZ);
    float x = riverX(wz) + ${MAGLEV_X.toFixed(1)} + aTrain.z;
    float y = ${(MAGLEV_Y + 1.1).toFixed(1)} + position.y * 0.95;
    vec3 p = vec3(x, y, camZ);
    vWorldPos = p;
    vUv = uv;
    vCol = dir > 0.0 ? mix(uPalA, uPalW, 0.45) : mix(uPalB, uPalW, 0.35);
    vAlpha = (0.85 + 0.65 * uHeat + 0.5 * uKick) * blackoutMask(tauOfWorldZ(wz));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const TRAIN_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec2 vUv;
varying vec3 vWorldPos, vCol;
varying float vAlpha;
void main() {
    float head = exp(-pow(vUv.x * 8.0, 2.0)) * 2.4;
    float body = smoothstep(0.65, 0.08, vUv.x) * (0.45 + 0.55 * step(0.25, fract(vUv.x * 16.0)));
    float streak = pow(1.0 - vUv.x, 1.6) * 0.65;
    float vy = exp(-pow((vUv.y - 0.5) * 3.2, 2.0));
    vec3 col = mix(vCol, vec3(1.0), head * 0.4) * vy * (head + body + streak) * vAlpha;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Infrastructure {
    constructor(globals) {
        this.group = new THREE.Group();

        // 1. Two active Cable-Stayed River Bridges wrapping smoothly along the infinite river
        this.bridgeGeo = buildBridgeGeometry();
        this.bridgeMat = new THREE.ShaderMaterial({
            vertexShader: BRIDGE_VERT, fragmentShader: BRIDGE_FRAG, uniforms: { ...globals },
        });
        this.cableGeo = buildBridgeCables();
        this.cableMat = new THREE.ShaderMaterial({
            vertexShader: CABLE_VERT, fragmentShader: CABLE_FRAG, uniforms: { ...globals },
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
        });
        this.bridges = [0, 1, 2].map(() => {
            const g = new THREE.Group();
            const m = new THREE.Mesh(this.bridgeGeo, this.bridgeMat);
            const c = new THREE.LineSegments(this.cableGeo, this.cableMat);
            m.frustumCulled = c.frustumCulled = false;
            m.renderOrder = 4;
            c.renderOrder = 15;
            g.add(m, c);
            this.group.add(g);
            return g;
        });

        // 2. Infinite GPU-curved East Embankment Maglev Track
        const segZ = 90;
        const len = FAR + BEHIND;
        this.maglevU = { ...globals, uSnap: { value: 0 } };
        this.maglevGeo = new THREE.BoxGeometry(4.2, 1.3, len, 1, 1, segZ);
        this.maglevGeo.translate(0, 0, (BEHIND - FAR) / 2);
        this.maglevRow = len / segZ;
        this.maglevMat = new THREE.ShaderMaterial({
            vertexShader: MAGLEV_VERT, fragmentShader: MAGLEV_FRAG, uniforms: this.maglevU,
        });
        this.maglevMesh = new THREE.Mesh(this.maglevGeo, this.maglevMat);
        this.maglevMesh.frustumCulled = false;
        this.maglevMesh.renderOrder = 3;
        this.group.add(this.maglevMesh);

        // 3. 8 Glowing Maglev Express Trains
        const quad = new THREE.PlaneGeometry(1, 1, 16, 1);
        const tGeo = this.trainGeo = new THREE.InstancedBufferGeometry();
        tGeo.index = quad.index;
        tGeo.setAttribute('position', quad.getAttribute('position'));
        tGeo.setAttribute('uv', quad.getAttribute('uv'));
        const trains = new Float32Array(8 * 4);
        for (let i = 0; i < 8; i++) {
            const dir = i < 4 ? 1 : -1;
            trains.set([(i % 4) / 4 + (dir < 0 ? 0.12 : 0), dir * (0.9 + (i % 3) * 0.08), dir * 1.15, i / 8], i * 4);
        }
        tGeo.setAttribute('aTrain', new THREE.InstancedBufferAttribute(trains, 4));
        tGeo.instanceCount = 8;
        this.trainMat = new THREE.ShaderMaterial({
            vertexShader: TRAIN_VERT, fragmentShader: TRAIN_FRAG, uniforms: { ...globals },
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        });
        this.trainMesh = new THREE.Mesh(tGeo, this.trainMat);
        this.trainMesh.frustumCulled = false;
        this.trainMesh.renderOrder = 22;
        this.group.add(this.trainMesh);
    }

    update(travel) {
        const dz = this.maglevRow;
        this.maglevU.uSnap.value = ((travel % dz) + dz) % dz;

        const k0 = Math.floor((travel - BEHIND) / BRIDGE_SPACING) + 1;
        this.bridges.forEach((g, i) => {
            const bz = bridgeWorldZ(k0 + i);
            g.position.set(riverCenterX(bz), 0, travel - bz);
        });
    }

    dispose() {
        this.bridgeGeo.dispose();
        this.bridgeMat.dispose();
        this.cableGeo.dispose();
        this.cableMat.dispose();
        this.maglevGeo.dispose();
        this.maglevMat.dispose();
        this.trainGeo.dispose();
        this.trainMat.dispose();
    }
}
