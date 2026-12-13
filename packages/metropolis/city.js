/**
 * Metropolis Infinite Evolving 360° Megalopolis Skyline — 1,680 skyscrapers in 1 draw call!
 *
 * Wraps seamlessly along the infinite winding Neon River in the vertex shader
 * (zero CPU cost per frame, 100% seek-accurate). Every skyscraper reads the song's
 * baked future/present envelopes & section palette at `tau = worldZ / uU`, so as you
 * navigate down the river the city literally evolves from district to district:
 *  - Intro / Breakdown: misty low-rise harbor lofts
 *  - Verse: dense midtown neon canyons
 *  - Build-up: towering cyber-gorge walls surging on both riverbanks
 *  - Pre-drop stop: dramatic dark blackout canyon ahead
 *  - Chorus / Drop: blazing 120-story overdrive megalopolis!
 *
 * Automatically clears the winding river, elevated East maglev viaduct, all bridge
 * approaches, and every Waterfront Peninsula Citadel plaza — zero overlaps!
 */
import { THREE, GLSL_NOISE, GLSL_COMMON } from './glsl.js';
import { BEHIND, RIVER_HALF_W, BRIDGE_SPACING, CITADEL_OFFSET, CITADEL_BANK_X } from './world.js';

const ROW_SPACING = 16.0;
const N_ROWS = 40;               // 40 * 16 = 640 units along Z (+110 behind to -530 ahead!)
const COLS_PER_TIER = [21, 15, 10]; // columns per riverbank side (21*2*40 = 1,680 buildings!)

function appendBox(out, x0, x1, y0, y1, z0, z1, part) {
    const pushQuad = (a, b, c, d, nx, ny, nz) => {
        const verts = [a, b, c, a, c, d];
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
        for (let i = 0; i < 6; i++) {
            out.pos.push(verts[i][0], verts[i][1], verts[i][2]);
            out.nrm.push(nx, ny, nz);
            out.uv.push(uvs[i][0], uvs[i][1]);
            out.part.push(part);
        }
    };
    pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1);
    pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1);
    pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0);
    pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0);
    pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0);
}

function buildTemplateGeometry() {
    const out = { pos: [], nrm: [], uv: [], part: [] };
    appendBox(out, -0.5, 0.5, 0.0, 1.0, -0.5, 0.5, 0);
    appendBox(out, -0.34, 0.34, 0.0, 1.0, -0.34, 0.34, 1);
    appendBox(out, -0.52, 0.52, 0.0, 1.0, -0.52, 0.52, 2);
    appendBox(out, -0.026, 0.026, 0.0, 1.0, -0.026, 0.026, 3);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
    geo.setAttribute('aPart', new THREE.Float32BufferAttribute(out.part, 1));
    return geo;
}

const VERT = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
attribute float aPart;
attribute vec3 aSlot;        // x = side (-1 West / +1 East), y = col (0..20), z = rowSlot (0..39)
uniform float uHeightScale, uDensity;

varying vec3 vWorldPos, vNormal;
varying vec2 vUv, vFaceSize;
varying float vPart, vTau, vSeed, vStyle, vBand, vEnergy, vLandmark, vHasSpire, vRad;

void main() {
    float side = aSlot.x;
    float colIdx = aSlot.y;
    float rSlot = aSlot.z;

    // Seamless infinite GPU row wrap along worldZ covering [+BEHIND .. -FAR] around the navigating river!
    float k0 = floor((uTravel - ${BEHIND.toFixed(1)}) / ${ROW_SPACING.toFixed(1)}) + 1.0;
    float worldRow = rSlot + floor((k0 - rSlot + ${(N_ROWS - 1).toFixed(1)}) / ${N_ROWS.toFixed(1)}) * ${N_ROWS.toFixed(1)};
    float worldZ = worldRow * ${ROW_SPACING.toFixed(1)};
    float camZ = uTravel - worldZ;
    float tau = tauOfWorldZ(worldZ);
    float row = rowOf(tau);

    // Deterministic architectural DNA locked to (side, colIdx, worldRow)
    vec2 bid = vec2(side * (colIdx + 1.0) * 3.7, worldRow * 1.13);
    float seed = floor(hash21(bid) * 2048.0) / 2048.0;
    float seed2 = hash21(bid + 19.37);
    float seed3 = hash21(bid + 53.11);

    // Follow the winding S-curve river cleanly on BOTH banks!
    // East bank (+1) starts slightly further out to give the elevated maglev viaduct generous clearance.
    float rx = riverX(worldZ);
    float bankStart = side > 0.0 ? 45.5 : 37.5;
    float colStep = 14.5 + colIdx * 0.65;
    float xPos = rx + side * (bankStart + colIdx * colStep + (seed2 - 0.5) * 2.8);
    float zJitter = (seed3 - 0.5) * 2.4;
    float wz = worldZ + zJitter;
    float cz = uTravel - wz;

    // Mathematical clearance checks:
    // 1. Leave open cross-streets every 5th row & bridge avenues every BRIDGE_SPACING (320)
    float bMod = abs(fract(wz / ${BRIDGE_SPACING.toFixed(1)} + 0.5) - 0.5) * ${BRIDGE_SPACING.toFixed(1)};
    float clearBridge = step(19.0, bMod);
    float clearStreet = step(0.5, mod(abs(worldRow), 5.0));

    // 2. Keep every Waterfront Peninsula Citadel plaza completely clear!
    float kCit = floor((wz - ${CITADEL_OFFSET.toFixed(1)}) / ${BRIDGE_SPACING.toFixed(1)} + 0.5);
    float citZ = kCit * ${BRIDGE_SPACING.toFixed(1)} + ${CITADEL_OFFSET.toFixed(1)};
    float citSide = mod(abs(kCit), 2.0) < 0.5 ? -1.0 : 1.0;
    float citOff = citSide > 0.0 ? ${(CITADEL_BANK_X + 6).toFixed(1)} : ${CITADEL_BANK_X.toFixed(1)};
    float citX = riverX(citZ) + citSide * citOff;
    float clearCitadel = step(27.0, length(vec2(xPos - citX, wz - citZ)));

    // 3. Keep the winding river & maglev completely clear even on tight S-bends!
    float slope = riverSlope(wz);
    float perpDist = abs(xPos - riverX(wz)) / sqrt(1.0 + slope * slope);
    float clearRiver = step(side > 0.0 ? 42.0 : 34.0, perpDist);

    // Sample the song's baked district energy, heat & frequency bands at THIS stretch of river!
    vec4 ea = texture2D(uEnvA, vec2(0.5, row));
    vec4 eb = texture2D(uEnvB, vec2(0.5, row));
    float build = mix(uBuild, palC(tau).a, uScored);
    float heat = mix(uHeat, palB(tau).a, uScored);
    float mass = mix(0.32 + 0.55 * uRms, eb.b, uScored);

    // Map frequency bands outward from the riverbanks:
    // waterfront = sub/bass, midtown = mid, outer megalopolis = high/air!
    float bandVal;
    if (colIdx < 2.5) bandVal = mix(mix(uSub, uBass, 0.5), mix(ea.r, ea.g, 0.5), uScored);
    else if (colIdx < 7.5) bandVal = mix(uMid, ea.b, uScored);
    else bandVal = mix(mix(uHigh, uAir, 0.45), mix(ea.a, eb.r, 0.5), uScored);

    // District evolution: intro/breakdown stays low waterfront docks; verse rises into midtown;
    // build surges into a towering cyber-gorge; chorus/drop explodes into a 120-story metropolis!
    float districtScale = mix(0.45, 1.25, clamp(heat * 0.65 + mass * 0.55, 0.0, 1.0));
    float gorgeSurge = build * 36.0 * exp(-colIdx * 0.35) * (0.65 + 0.55 * seed2);
    float landmark = step(0.89, seed) * step(1.5, colIdx) * step(colIdx, 12.0);
    float w = (7.2 + 4.4 * seed2) * (1.0 + colIdx * 0.045);
    float d = (7.2 + 4.2 * seed3) * (1.0 + colIdx * 0.035);

    float archProfile = 0.45 + 1.3 * pow(seed, 1.55);
    float radialDist = length(vec2(xPos - riverX(uTravel), cz));
    float kickW = radialKickWave(radialDist);
    float dropW = radialDropShock(radialDist);

    float h = (11.0 + 36.0 * mass + 24.0 * bandVal * bandVal) * archProfile * districtScale * uHeightScale
            + landmark * (26.0 + 32.0 * seed2) + gorgeSurge;
    h *= 1.0 + 0.06 * uSub * exp(-abs(cz) * 0.015) + 0.07 * kickW + 0.14 * dropW;

    // Smooth emergence from the distant river horizon mist so buildings never pop!
    float horizonGrow = smoothstep(-520.0, -370.0, cz) * smoothstep(115.0, 65.0, cz);
    float present = step(1.0 - uDensity, seed * 0.88 + 0.12) * clearBridge * clearStreet * clearCitadel * clearRiver;
    h = h * present * horizonGrow;

    // Discard cleared/hidden lots completely so ZERO flat roofs or helipads ever appear on the ground!
    if (h < 1.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vWorldPos = vec3(0.0);
        vNormal = vec3(0.0, 1.0, 0.0);
        vUv = vec2(0.0);
        vFaceSize = vec2(1.0);
        vPart = 0.0; vTau = 0.0; vSeed = 0.0; vStyle = 0.0;
        vBand = 0.0; vEnergy = 0.0; vLandmark = 0.0; vHasSpire = 0.0; vRad = 0.0;
        return;
    }

    float hasCap = step(0.32, seed2) * step(16.0, h);
    float capH = hasCap * h * (0.14 + 0.18 * seed3);
    float crownH = step(14.0, h) * (0.28 + 0.22 * landmark);
    float hasSpire = min(1.0, (step(0.68, seed3) + landmark) * step(26.0, h));
    float spireH = hasSpire * (7.0 + 18.0 * seed + 9.0 * landmark);

    vec3 local = position;
    vec3 p;
    vec2 faceSize = vec2(w, h);
    if (aPart < 0.5) {
        p = vec3(local.x * w, local.y * h, local.z * d);
        faceSize = vec2(abs(normal.x) > 0.5 ? d : w, h);
    } else if (aPart < 1.5) {
        float cw = w * (0.58 + 0.2 * seed);
        float cd = d * (0.58 + 0.2 * seed2);
        p = vec3(local.x * cw * hasCap, h + local.y * capH, local.z * cd * hasCap);
        faceSize = vec2(abs(normal.x) > 0.5 ? cd : cw, capH);
    } else if (aPart < 2.5) {
        float crownBase = max(0.0, h - crownH);
        p = vec3(local.x * w, crownBase + local.y * crownH * step(14.0, h), local.z * d);
        faceSize = vec2(w, crownH);
    } else {
        float sw = 0.22 + 0.14 * landmark;
        p = vec3(local.x * sw * hasSpire, h + capH + local.y * spireH, local.z * sw * hasSpire);
        faceSize = vec2(sw, spireH);
    }

    vec3 worldPos = vec3(xPos + p.x, p.y, cz + p.z);
    vWorldPos = worldPos;
    vNormal = normal;
    vUv = uv;
    vFaceSize = max(faceSize, vec2(0.01));
    vPart = aPart;
    vTau = tau;
    vSeed = seed;
    vStyle = floor(seed2 * 4.0);
    vBand = bandVal;
    vEnergy = clamp(mass * 0.7 + heat * 0.45, 0.0, 1.4);
    vLandmark = landmark;
    vHasSpire = hasSpire;
    vRad = radialDist;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}`;

const FRAG = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
uniform float uNeonGain, uWarmMix;

varying vec3 vWorldPos, vNormal;
varying vec2 vUv, vFaceSize;
varying float vPart, vTau, vSeed, vStyle, vBand, vEnergy, vLandmark, vHasSpire, vRad;

void main() {
    vec4 pa = mix(vec4(uPalA, 0.5), palA(vTau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(vTau), uScored);
    vec4 pc = mix(vec4(uPalC, uBuild), palC(vTau), uScored);
    float heat = pb.a;
    float build = pc.a;
    float blk = blackoutMask(vTau);

    float kickWave = radialKickWave(vRad);
    float shock = radialDropShock(vRad);

    vec3 accent = mix(pa.rgb, pb.rgb, step(0.5, vSeed));
    vec3 secondary = mix(pb.rgb, pc.rgb, step(0.6, fract(vSeed * 7.3)));

    if (vPart > 1.5 && vPart < 2.5) {
        float isSide = 1.0 - step(0.5, vNormal.y);
        float hasCrown = min(1.0, step(0.32, vSeed) + vLandmark);
        float glow = (0.45 + 0.72 * heat + 0.55 * uKick + 1.0 * kickWave + 1.5 * shock) * uNeonGain * hasCrown;
        vec3 col = mix(accent, uPalW, 0.16 + 0.25 * uKick) * glow * isSide * blk;
        col += uDeep * 0.02 * (1.0 - isSide);
        gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
        return;
    }

    if (vPart > 2.5) {
        float tip = smoothstep(0.84, 0.98, vUv.y);
        float blink = 0.25 + 0.75 * smoothstep(0.35, 0.85, sin(uNow * (2.6 + 1.4 * vSeed) + vSeed * 40.0));
        vec3 beaconCol = mix(vec3(1.0, 0.07, 0.04), uPalW, 0.18);
        vec3 col = uDeep * 0.04 + accent * 0.1 * (1.0 - vUv.y) * blk
                 + beaconCol * tip * (1.5 + 1.7 * blink + 0.9 * uSnare) * vHasSpire;
        gl_FragColor = vec4(applyBayFog(col * max(uDim, 0.25 * tip), vWorldPos), 1.0);
        return;
    }

    bool isRoof = vNormal.y > 0.5;
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDir)), 0.0, 1.0), 2.5);
    vec3 base = uDeep * 0.02 + vec3(0.004, 0.005, 0.011);
    base += mix(uHorizon, pa.rgb, 0.35) * fresnel * (0.045 + 0.06 * heat);

    if (isRoof) {
        vec2 rp = (vUv - 0.5) * 2.0;
        float rim = smoothstep(0.88, 0.98, max(abs(rp.x), abs(rp.y)));
        vec3 col = base * 1.15 + accent * rim * (0.24 + 0.42 * heat + 0.55 * kickWave) * uNeonGain * blk;
        // Only place helipads on genuine tall skyscraper rooftops (never low roofs or ground!)
        if (vPart < 0.5 && vWorldPos.y > 32.0 && vSeed > 0.80) {
            float r = length(rp);
            float padRing = exp(-pow((r - 0.56) / 0.045, 2.0));
            float hBar = (step(abs(rp.x - 0.18), 0.06) + step(abs(rp.x + 0.18), 0.06)) * step(abs(rp.y), 0.28)
                       + step(abs(rp.y), 0.055) * step(abs(rp.x), 0.20);
            col += mix(pc.rgb, uPalW, 0.4) * (padRing + clamp(hBar, 0.0, 1.0) * 0.8) * (0.35 + 0.48 * heat) * blk;
        }
        gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
        return;
    }

    float style = floor(vStyle + 0.5);
    float seedInt = floor(vSeed * 2048.0 + 0.5);
    vec2 mPos = vUv * vFaceSize;
    float colPitch = style < 0.5 ? 1.15 : (style < 1.5 ? 0.88 : (style < 2.5 ? 1.02 : 1.25));
    float floorPitch = style < 0.5 ? 1.42 : (style < 1.5 ? 1.82 : (style < 2.5 ? 1.32 : 1.55));
    vec2 cell = vec2(mPos.x / colPitch, mPos.y / floorPitch);
    vec2 cid = floor(cell);
    vec2 cf = fract(cell);

    vec2 fw = fwidth(cell);
    float aaFade = 1.0 - smoothstep(0.32, 0.88, max(fw.x, fw.y));

    float winX, winY;
    if (style < 0.5) {
        winX = smoothstep(0.06, 0.14, cf.x) * smoothstep(0.94, 0.86, cf.x);
        winY = smoothstep(0.24, 0.34, cf.y) * smoothstep(0.80, 0.70, cf.y);
    } else if (style < 1.5) {
        winX = smoothstep(0.22, 0.32, cf.x) * smoothstep(0.78, 0.68, cf.x);
        winY = smoothstep(0.10, 0.18, cf.y) * smoothstep(0.90, 0.82, cf.y);
    } else if (style < 2.5) {
        winX = smoothstep(0.14, 0.24, cf.x) * smoothstep(0.86, 0.76, cf.x);
        winY = smoothstep(0.20, 0.30, cf.y) * smoothstep(0.80, 0.70, cf.y);
    } else {
        winX = smoothstep(0.08, 0.16, cf.x) * smoothstep(0.92, 0.84, cf.x);
        winY = smoothstep(0.16, 0.25, cf.y) * smoothstep(0.86, 0.77, cf.y);
    }
    float winMask = winX * winY * aaFade;
    float margin = smoothstep(0.025, 0.065, vUv.x) * smoothstep(0.975, 0.935, vUv.x) * smoothstep(0.985, 0.94, vUv.y);
    winMask *= margin;

    float roomRnd = hash21(cid + vec2(mod(seedInt, 97.0) * 1.13, floor(seedInt / 97.0) * 1.71));
    float roomRnd2 = hash21(cid * 1.37 + vec2(mod(seedInt, 61.0) * 2.17, 13.7));
    float floorRnd = hash11(cid.y * 1.73 + mod(seedInt, 113.0));

    float eqCeiling = clamp(0.18 + 0.56 * vEnergy + 0.42 * vBand + 0.22 * kickWave, 0.16, 1.15);
    float belowEq = smoothstep(eqCeiling + 0.15, eqCeiling - 0.12, vUv.y);
    float mechFloor = step(0.11, fract((cid.y + 3.0) / 11.0));
    float occupancy = mix(0.20, 0.78, belowEq) * (0.48 + 0.52 * floorRnd);
    float lit = step(1.0 - occupancy, roomRnd) * mechFloor;

    float interiorShade = mix(0.52, 1.15, smoothstep(0.15, 0.85, cf.y)) * (0.78 + 0.22 * smoothstep(0.2, 0.7, roomRnd2));
    float flicker = 0.84 + 0.16 * sin(uNow * (0.35 + 1.8 * roomRnd2) + roomRnd2 * 30.0);
    float hatSpark = uHat * step(0.94, roomRnd2) * 1.15;

    vec3 warmOffice = mix(vec3(1.0, 0.66, 0.28), vec3(0.96, 0.86, 0.72), roomRnd2);
    vec3 neonWin = mix(accent, secondary, step(0.55, roomRnd2));
    float useWarm = step(1.0 - uWarmMix, fract(roomRnd * 3.1 + floorRnd * 0.5));
    vec3 winCol = mix(neonWin, warmOffice, useWarm);

    float crest = exp(-pow((vUv.y - eqCeiling) / 0.1, 2.0)) * (0.28 + 0.65 * heat);
    vec3 windows = winCol * winMask * lit * interiorShade * (0.36 + 0.58 * heat + 0.42 * crest + hatSpark) * flicker;
    windows += winCol * (1.0 - aaFade) * margin * belowEq * (0.10 + 0.16 * heat);
    base += uHorizon * 0.025 * winMask * (1.0 - lit);

    if (style > 2.5) {
        vec2 diag = fract(mPos / 8.0);
        float xbrace = exp(-abs(diag.x - diag.y) * 22.0) + exp(-abs(diag.x + diag.y - 1.0) * 22.0);
        base += accent * xbrace * 0.055 * (0.4 + 0.6 * heat);
    }

    float storefront = smoothstep(3.6, 0.5, vWorldPos.y) * step(0.06, vUv.x) * step(vUv.x, 0.94);
    float shopBand = smoothstep(2.9, 2.3, vWorldPos.y) * smoothstep(0.2, 0.7, vWorldPos.y);
    float shopDiv = smoothstep(0.12, 0.22, fract(mPos.x * 0.42)) * smoothstep(0.88, 0.78, fract(mPos.x * 0.42));
    vec3 shopGlow = mix(secondary, warmOffice, 0.3) * storefront * shopBand * shopDiv * (0.35 + 0.45 * uBass + 0.35 * heat);

    float hasStrip = min(1.0, step(0.58, fract(vSeed * 5.3)) + vLandmark);
    float cornerEdge = smoothstep(0.028, 0.0, min(vUv.x, 1.0 - vUv.x)) * hasStrip;
    float chase = 0.45 + 0.55 * sin(vWorldPos.y * 0.35 - uNow * (4.0 + 10.0 * build) + vSeed * 20.0);
    float edgeBoost = (0.28 + 0.62 * heat + 1.15 * build * chase + 1.2 * kickWave + 1.7 * shock) * uNeonGain;
    vec3 neonEdges = mix(accent, uPalW, 0.15 + 0.32 * kickWave) * cornerEdge * edgeBoost;

    float beltY = 0.58 + 0.2 * fract(vSeed * 9.1);
    float belt = exp(-pow((vUv.y - beltY) / 0.006, 2.0)) * min(1.0, step(0.68, vSeed) + vLandmark);
    neonEdges += mix(secondary, uPalW, 0.28) * belt * (0.45 + 0.78 * heat + 0.8 * uSnare) * uNeonGain;

    vec3 surge = accent * kickWave * (0.1 + 0.4 * winMask)
               + mix(accent, uPalW, 0.55) * shock * (0.26 + 0.85 * winMask);

    vec3 col = base + (windows + shopGlow + neonEdges + surge) * blk;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class City {
    constructor(globals) {
        this.uniforms = {
            ...globals,
            uHeightScale: { value: 1.0 },
            uDensity: { value: 0.92 },
            uNeonGain: { value: 1.0 },
            uWarmMix: { value: 0.4 },
        };
        this.geometry = buildTemplateGeometry();
        const maxCols = COLS_PER_TIER[0];
        const maxTotal = maxCols * 2 * N_ROWS;
        const slots = new Float32Array(maxTotal * 3);
        let o = 0;
        for (let c = 0; c < maxCols; c++) {
            for (const side of [-1, 1]) {
                for (let r = 0; r < N_ROWS; r++) {
                    slots[o++] = side;
                    slots[o++] = c;
                    slots[o++] = r;
                }
            }
        }
        this.geometry.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slots, 3));
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
        });
        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 2;
        this.tier = -1;
        this.setQuality(0);
    }

    setQuality(tier) {
        if (tier === this.tier) return;
        this.tier = tier;
        const cols = COLS_PER_TIER[tier] || COLS_PER_TIER[2];
        this.geometry.instanceCount = cols * 2 * N_ROWS;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
    }
}
