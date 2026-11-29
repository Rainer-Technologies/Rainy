/**
 * Metropolis Infinite Winding Mirror River & Evolving Urban Ground.
 *
 * Snaps to a worldZ lattice (`uSnap`) so asphalt, river currents, reflections,
 * cross-boulevards, and glowing waterfront promenades scroll seamlessly with zero swimming.
 * Every point samples the song's baked palette & energy at `tau = worldZ / uU`,
 * so upcoming river bends already glow in the next section's colours (and plunge
 * into blackout ahead of a pre-drop silence!).
 */
import { THREE, GLSL_NOISE, GLSL_COMMON } from './glsl.js';
import { FAR, BEHIND, RIVER_HALF_W, BRIDGE_SPACING, CITADEL_OFFSET, CITADEL_BANK_X } from './world.js';

const GROUND_W = 1900;
const GROUND_L = 1900;
const SEG_Z = 96;

const VERT = /* glsl */`
${GLSL_COMMON}
uniform float uSnap;
varying vec3 vWorldPos;
varying float vWorldZ, vTau;

void main() {
    float camZ = position.z + uSnap;
    float wz = worldZOf(camZ);
    float rx = riverX(wz);
    float slope = riverSlope(wz);
    float rDist = abs(position.x - rx) / sqrt(1.0 + slope * slope);
    float isWater = 1.0 - smoothstep(${(RIVER_HALF_W - 1.5).toFixed(1)}, ${(RIVER_HALF_W + 1.5).toFixed(1)}, rDist);
    vec3 p = vec3(position.x, -1.3 * isWater, camZ);
    vWorldPos = p;
    vWorldZ = wz;
    vTau = tauOfWorldZ(wz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */`
#define FBM_OCTAVES 3
${GLSL_NOISE}
${GLSL_COMMON}
uniform float uWetness;
uniform vec4 uPool;
uniform vec3 uPoolCol;
varying vec3 vWorldPos;
varying float vWorldZ, vTau;

float rainRipples(vec2 p, float t) {
    vec2 cell = floor(p);
    vec2 f = fract(p) - 0.5;
    float h = hash21(cell);
    vec2 jit = (hash22(cell + 11.7) - 0.5) * 0.5;
    float age = fract(t * (0.85 + 0.5 * h) + h * 7.13);
    float d = length(f - jit);
    float ring = sin((d - age * 0.42) * 48.0) * exp(-abs(d - age * 0.42) * 24.0);
    return max(0.0, ring) * (1.0 - age) * step(0.3, h);
}

void main() {
    float wx = vWorldPos.x;
    float wz = vWorldZ;
    vec2 wXZ = vec2(wx, wz);

    // Sample the song's district colours & energy at THIS point along the winding river!
    vec4 pa = mix(vec4(uPalA, 0.5), palA(vTau), uScored);
    vec4 pb = mix(vec4(uPalB, uHeat), palB(vTau), uScored);
    float heat = pb.a;
    float blk = blackoutMask(vTau);

    float rx = riverX(wz);
    float slope = riverSlope(wz);
    float rDist = abs(wx - rx) / sqrt(1.0 + slope * slope);
    float camDist = length(vWorldPos - cameraPosition);
    float radialDist = length(vec2(wx - riverX(uTravel), vWorldPos.z));
    float kickW = radialKickWave(radialDist);
    float dropW = radialDropShock(radialDist);

    // =========================================================================
    // 1. WINDING MIRROR NEON RIVER
    // =========================================================================
    if (rDist < ${RIVER_HALF_W.toFixed(1)}) {
        vec2 wUv = vec2(wx - rx, wz) * 0.055;
        float w1 = fbm(wUv + vec2(0.0, -uNow * 0.18));
        float w2 = fbm(wUv * 2.4 + vec2(uNow * 0.07, -uNow * 0.26));
        float wave = w1 * 0.58 + w2 * 0.42;
        vec3 nrm = normalize(vec3((w1 - 0.5) * 0.22, 1.0, (w2 - 0.5) * 0.22));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - clamp(dot(nrm, viewDir), 0.0, 1.0), 2.8);

        vec3 col = uDeep * 0.014 + vec3(0.002, 0.004, 0.01);

        // Rich neon skyscraper reflections pouring off both evolving riverbanks!
        float bankProx = smoothstep(0.0, ${RIVER_HALF_W.toFixed(1)}, rDist);
        float glint = smoothstep(0.48, 0.90, vnoise(vec2(rDist * 0.38 + w1 * 3.0, wz * 0.08 - uNow * 0.3)));
        vec3 bankTone = mix(pa.rgb, pb.rgb, 0.5 + 0.5 * sin(wz * 0.045 + w1 * 4.0));
        bankTone = mix(bankTone, vec3(1.0, 0.72, 0.35), smoothstep(0.62, 0.92, w2) * 0.4);
        col += bankTone * (0.28 + 0.72 * bankProx) * (0.32 + 0.8 * heat) * (0.35 + 0.85 * glint) * (0.35 + 0.65 * fresnel) * blk;

        // Luminous neon embankment wall reflection + subtle glowing center guide current!
        float edgeGlow = exp(-max(0.0, ${RIVER_HALF_W.toFixed(1)} - rDist) * 0.46);
        float guide = exp(-pow(rDist / 1.8, 2.0)) * (0.08 + 0.85 * max(uStop, palW(vTau).a * uScored));
        col += mix(pa.rgb, uPalW, 0.35) * edgeGlow * (0.55 + 0.65 * uKick) * blk;
        col += uPalW * guide * (0.7 + 0.3 * wave);

        col += uHorizon * (0.04 + 0.16 * fresnel) * (0.65 + 0.35 * wave);
        col += mix(pa.rgb, pb.rgb, 0.4) * kickW * (0.22 + 0.5 * wave) * blk;
        col += mix(pa.rgb, uPalW, 0.6) * dropW * (0.55 + 0.95 * wave);

        if (uRain > 0.05 && camDist < 105.0) {
            float rip = rainRipples(wXZ * 0.56, uNow) * smoothstep(105.0, 14.0, camDist) * uRain;
            col += mix(pa.rgb, uPalW, 0.5) * rip * 0.16;
        }
        gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
        return;
    }

    // =========================================================================
    // 2. ENDLESS EVOLVING WET METROPOLIS STREETS & WATERFRONT PENINSULAS
    // =========================================================================
    float puddle = fbm(wXZ * 0.065);
    float micro = vnoise(wXZ * 1.8);
    float wet = clamp((0.3 + 0.7 * smoothstep(0.32, 0.68, puddle)) * uWetness * (0.45 + 0.55 * uRain), 0.12, 1.0);

    // Bridge cross-boulevards every BRIDGE_SPACING (320 units)
    float bMod = abs(fract(wz / ${BRIDGE_SPACING.toFixed(1)} + 0.5) - 0.5) * ${BRIDGE_SPACING.toFixed(1)};
    float onBridgeAve = 1.0 - smoothstep(9.0, 10.2, bMod);

    // Urban block cross-streets
    vec2 blkUv = wXZ / 74.0;
    vec2 bDist = abs(fract(blkUv + 0.5) - 0.5) * 74.0;
    float onGridRoad = max(1.0 - smoothstep(4.2, 5.2, bDist.x), 1.0 - smoothstep(4.2, 5.2, bDist.y));
    float onRoad = clamp(max(onBridgeAve, onGridRoad), 0.0, 1.0);

    vec3 col = uDeep * 0.012 + vec3(0.004, 0.005, 0.009) * (0.65 + 0.35 * micro);
    float gloss = fbm(wXZ * 0.14 + vec2(uNow * 0.04, -uNow * 0.03));
    vec3 reflCol = mix(pa.rgb, pb.rgb, smoothstep(0.35, 0.68, gloss));
    col += reflCol * (0.04 + 0.16 * heat) * gloss * wet * (0.35 + 0.65 * onRoad) * blk;

    // Glowing waterfront seawall promenade rails along both winding riverbanks!
    float bankRail = exp(-pow((rDist - ${(RIVER_HALF_W + 0.9).toFixed(1)}) / 0.38, 2.0));
    col += mix(pb.rgb, uPalW, 0.35) * bankRail * (0.72 + 0.65 * uKick + 0.4 * heat) * blk;

    // Illuminated plaza rings around each Waterfront Peninsula Citadel (halfway between bridges!)
    float kCit = floor((wz - ${CITADEL_OFFSET.toFixed(1)}) / ${BRIDGE_SPACING.toFixed(1)} + 0.5);
    float cz = kCit * ${BRIDGE_SPACING.toFixed(1)} + ${CITADEL_OFFSET.toFixed(1)};
    float cSide = mod(abs(kCit), 2.0) < 0.5 ? -1.0 : 1.0;
    float cOff = cSide > 0.0 ? ${(CITADEL_BANK_X + 6).toFixed(1)} : ${CITADEL_BANK_X.toFixed(1)};
    float cx = riverX(cz) + cSide * cOff;
    float cDist = length(vec2(wx - cx, wz - cz));
    if (cDist < 26.0) {
        float cRing = exp(-pow((cDist - 15.5) / 0.3, 2.0)) + exp(-pow((cDist - 22.0) / 0.32, 2.0));
        col += mix(pa.rgb, uPalW, 0.35) * cRing * (0.6 + 0.7 * uKick + 0.45 * heat) * blk;
    }

    // Bridge avenue neon curbs & dashed centerlines
    float aveCurb = exp(-pow((bMod - 9.5) / 0.22, 2.0));
    float aveDash = exp(-pow(bMod / 0.16, 2.0)) * step(0.46, fract(wx * 0.11));
    col += mix(pa.rgb, uPalW, 0.25) * aveCurb * (0.5 + 0.55 * uKick + 0.35 * heat) * blk;
    col += mix(uPalW, pb.rgb, 0.3) * aveDash * (0.3 + 0.24 * heat) * blk;

    // Endless city grid shimmer into the far horizon
    vec2 farGrid = wXZ / 14.5;
    vec2 fgFw = fwidth(farGrid);
    vec2 fgL = abs(fract(farGrid - 0.5) - 0.5) / max(fgFw, vec2(1e-4));
    float gridLine = (1.0 - min(min(fgL.x, fgL.y), 1.0)) * smoothstep(0.95, 0.2, max(fgFw.x, fgFw.y));
    float farGlow = smoothstep(260.0, 620.0, abs(wx - rx)) * (0.4 + 0.6 * vnoise(wXZ * 0.025));
    col += pa.rgb * gridLine * (0.09 + 0.16 * heat) * blk;
    col += mix(pa.rgb, vec3(1.0, 0.72, 0.36), vnoise(wXZ * 0.04)) * farGlow * (0.12 + 0.2 * heat) * blk;

    if (uRain > 0.05 && camDist < 85.0) {
        float rip = rainRipples(wXZ * 0.62, uNow) * smoothstep(85.0, 12.0, camDist) * uRain * wet;
        col += mix(pa.rgb, uPalW, 0.45) * rip * 0.15;
    }

    col += mix(pa.rgb, pb.rgb, 0.35) * kickW * (0.24 * onRoad + 0.45 * aveCurb + 0.14 * gridLine) * blk;
    col += mix(pa.rgb, uPalW, 0.6) * dropW * (0.55 + 1.0 * wet);

    vec2 pd = (vWorldPos.xz - uPool.xy) / max(uPool.z, 0.001);
    col += uPoolCol * uPool.w * exp(-dot(pd, pd)) * 0.38;

    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

export class Island {
    constructor(globals) {
        this.uniforms = {
            ...globals,
            uSnap: { value: 0 },
            uWetness: { value: 0.88 },
            uPool: { value: new THREE.Vector4(0, 0, 1, 0) },
            uPoolCol: { value: new THREE.Vector3() },
        };
        const geo = new THREE.PlaneGeometry(GROUND_W, GROUND_L, 72, SEG_Z);
        geo.rotateX(-Math.PI / 2);
        // Center forward-biased around the navigating river view (+BEHIND to -FAR and far beyond)
        geo.translate(0, 0, -240);
        this.rowLength = GROUND_L / SEG_Z;
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
        });
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 0;
    }

    scroll(travelled) {
        const dz = this.rowLength;
        this.uniforms.uSnap.value = ((travelled % dz) + dz) % dz;
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
