/**
 * Metropolis Central Megaspire Citadel — the 360° architectural heart of the island.
 *
 * Replaces any horizon sun/moon disc with a genuine monumental 3D twisted glass
 * skyscraper rising at (0, 0, 0):
 *  - Stepped twisting octagonal tower shaft with 8 glowing spiraling structural fins
 *  - Curved 360° LED mega-facade wrapping mid-tower that projects the song's album art
 *    through a fine architectural LED dot-matrix shader
 *  - Cantilevered summit observatory halo displaying instrumental break progress
 *  - Piercing sky antenna spire with pulsing aviation beacon & drop sky-pillar
 */
import { THREE, GLSL_NOISE, GLSL_COMMON, blankTexture } from './glsl.js';
import { BRIDGE_SPACING, CITADEL_OFFSET, citadelPos } from './world.js';

/** Build a smoothly twisting, tapering architectural tower mesh (y in 0..114). */
function buildTwistedSpireGeometry() {
    const segY = 36;
    const sides = 8;
    const pos = [], nrm = [], uv = [];
    const height = 114;

    const radiusAt = (t) => {
        // Stepped tapering architectural silhouette (Burj / Neo-Tokyo megatower profile)
        const base = 11.4 * Math.pow(1.0 - t * 0.72, 0.85);
        const step1 = t > 0.32 ? 0.92 : 1.0;
        const step2 = t > 0.64 ? 0.88 : 1.0;
        const crown = t > 0.90 ? 1.08 : 1.0;
        return base * step1 * step2 * crown;
    };

    const twistAt = (t) => t * 0.95; // ~55 degree architectural twist

    const ringPt = (iy, ix) => {
        const ty = iy / segY;
        const ang = (ix / sides) * Math.PI * 2 + twistAt(ty);
        const r = radiusAt(ty);
        return [Math.cos(ang) * r, ty * height, Math.sin(ang) * r];
    };

    for (let iy = 0; iy < segY; iy++) {
        const ty0 = iy / segY, ty1 = (iy + 1) / segY;
        for (let ix = 0; ix < sides; ix++) {
            const p00 = ringPt(iy, ix);
            const p10 = ringPt(iy, ix + 1);
            const p01 = ringPt(iy + 1, ix);
            const p11 = ringPt(iy + 1, ix + 1);

            const ux = p10[0] - p00[0], uy = p10[1] - p00[1], uz = p10[2] - p00[2];
            const vx = p01[0] - p00[0], vy = p01[1] - p00[1], vz = p01[2] - p00[2];
            let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;

            const u0 = ix / sides, u1 = (ix + 1) / sides;
            const tris = [
                [p00, u0, ty0], [p01, u0, ty1], [p10, u1, ty0],
                [p10, u1, ty0], [p01, u0, ty1], [p11, u1, ty1],
            ];
            for (const [p, u, v] of tris) {
                pos.push(p[0], p[1], p[2]);
                nrm.push(nx, ny, nz);
                uv.push(u, v);
            }
        }
    }

    // Add tall tapering spire mast rising from y=114 to y=156
    const mastSides = 6;
    for (let i = 0; i < mastSides; i++) {
        const a0 = (i / mastSides) * Math.PI * 2;
        const a1 = ((i + 1) / mastSides) * Math.PI * 2;
        const r0 = 1.65, r1 = 0.16;
        const y0 = 114, y1 = 156;
        const p00 = [Math.cos(a0) * r0, y0, Math.sin(a0) * r0];
        const p10 = [Math.cos(a1) * r0, y0, Math.sin(a1) * r0];
        const p01 = [Math.cos(a0) * r1, y1, Math.sin(a0) * r1];
        const p11 = [Math.cos(a1) * r1, y1, Math.sin(a1) * r1];
        const nx = Math.cos((a0 + a1) * 0.5), nz = Math.sin((a0 + a1) * 0.5);
        const tris = [
            [p00, 0, 1.01], [p01, 0, 1.4], [p10, 1, 1.01],
            [p10, 1, 1.01], [p01, 0, 1.4], [p11, 1, 1.4],
        ];
        for (const [p, u, v] of tris) {
            pos.push(p[0], p[1], p[2]);
            nrm.push(nx, 0.15, nz);
            uv.push(u, v);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return geo;
}

const SPIRE_VERT = /* glsl */`
varying vec3 vWorldPos, vNormal;
varying vec2 vUv;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = mat3(modelMatrix) * normal;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SPIRE_FRAG = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
uniform float uFill;
varying vec3 vWorldPos, vNormal;
varying vec2 vUv;

void main() {
    float y = vWorldPos.y;
    float wz = worldZOf(vWorldPos.z);
    float tau = tauOfWorldZ(wz);
    float shock = radialDropShock(length(vec2(vWorldPos.x - riverX(uTravel), vWorldPos.z)));
    float blk = blackoutMask(tau);

    // ---- Spire antenna mast (y > 114) ----
    if (vUv.y > 1.005) {
        float t = clamp((y - 114.0) / 42.0, 0.0, 1.0);
        float tip = smoothstep(0.86, 0.99, t);
        float pulse = 0.3 + 0.7 * smoothstep(0.2, 0.9, sin(uNow * 3.8));
        float charge = smoothstep(0.0, 1.0, uBuild) * (0.5 + 0.5 * sin(t * 28.0 - uNow * 16.0));
        vec3 col = uDeep * 0.05 + mix(uPalA, uPalW, 0.45) * (0.25 + 0.85 * uHeat + 1.5 * charge + 1.8 * shock) * (1.0 - 0.65 * t) * blk;
        col += vec3(1.0, 0.12, 0.08) * tip * (2.0 + 2.4 * pulse + 1.5 * uSnare);
        gl_FragColor = vec4(applyBayFog(col * max(uDim, 0.3 * tip), vWorldPos), 1.0);
        return;
    }

    // ---- Main twisted architectural tower ----
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - clamp(abs(dot(normalize(vNormal), viewDir)), 0.0, 1.0), 2.4);

    // Deep tinted obsidian architectural glass catching sky & neon horizon glow.
    vec3 col = uDeep * 0.025 + vec3(0.005, 0.007, 0.015);
    col += mix(uHorizon, uPalA, 0.45) * fresnel * (0.14 + 0.28 * uHeat);

    // 8 twisting glowing structural corner fins!
    float finEdge = fract(vUv.x * 8.0);
    float fin = smoothstep(0.055, 0.0, min(finEdge, 1.0 - finEdge));
    float chase = 0.4 + 0.6 * sin(vUv.y * 32.0 - uNow * (3.5 + 12.0 * uBuild));
    float finPower = (0.55 + 0.85 * uHeat + 1.2 * uKick + 1.8 * uBuild * chase + 2.2 * shock);
    col += mix(uPalA, uPalW, 0.22 + 0.35 * uKick) * fin * finPower * blk;

    // Horizontal architectural floor ribs + audio-reactive vertical VU tower meter!
    float fl = fract(vUv.y * 54.0);
    float floorLine = smoothstep(0.14, 0.0, abs(fl - 0.5));
    float colWin = smoothstep(0.12, 0.24, finEdge) * smoothstep(0.88, 0.76, finEdge);
    float vuHeight = clamp(0.18 + 0.45 * uRms + 0.35 * uSub + 0.22 * uKick, 0.12, 1.0);
    float vuOn = smoothstep(vuHeight + 0.08, vuHeight - 0.06, vUv.y);
    vec3 bandCol = mix(uPalA, uPalB, smoothstep(0.15, 0.75, vUv.y));
    bandCol = mix(bandCol, uPalC, smoothstep(0.65, 0.98, vUv.y));
    col += bandCol * floorLine * colWin * (0.18 + 0.72 * vuOn * (0.5 + 0.8 * uHeat)) * blk;

    // Glowing architectural observatory crown collar at top (y = 100..113) + interlude progress arc!
    float crown = smoothstep(0.87, 0.90, vUv.y) * smoothstep(0.995, 0.96, vUv.y);
    float ang = fract(atan(vWorldPos.x, vWorldPos.z) / 6.2831853 + 1.0);
    float arcFill = step(ang, uFill) * step(0.005, uFill);
    col += mix(uPalB, uPalW, 0.45) * crown * (0.45 + 0.7 * uKick + 0.5 * uHeat) * blk;
    col += uPalW * crown * arcFill * 2.2;

    // Dramatic heartbeat pulse inside the core during a pre-drop blackout!
    if (uStop > 0.05) {
        float beatGlow = exp(-abs(vUv.y - 0.5) * 8.0) * (0.35 + 0.65 * sin(uNow * 6.0));
        col += uPalA * beatGlow * uStop * 0.9;
    }

    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), 1.0);
}`;

// Curved 360° architectural LED facade wrapping mid-tower (y = 32..64, 3 tiled curved panels).
const LED_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vUv = uv;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const LED_FRAG = /* glsl */`
${GLSL_NOISE}
${GLSL_COMMON}
uniform sampler2D uCover;
uniform float uHasCover;
varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
    // 3 panoramic curved LED displays around the 360° tower circumference with sleek glass dividers.
    float panelX = fract(vUv.x * 3.0);
    float frameX = smoothstep(0.04, 0.075, panelX) * smoothstep(0.96, 0.925, panelX);
    float frameY = smoothstep(0.03, 0.07, vUv.y) * smoothstep(0.97, 0.93, vUv.y);
    float inScreen = frameX * frameY;

    vec2 suv = vec2((panelX - 0.06) / 0.88, (vUv.y - 0.05) / 0.90);
    vec3 cov = toLinear(texture2D(uCover, clamp(suv, 0.0, 1.0)).rgb);
    float lum = dot(cov, vec3(0.2126, 0.7152, 0.0722));
    vec3 washed = mix(cov, mix(uPalA, uPalW, smoothstep(0.1, 0.9, lum)) * (0.28 + 0.85 * lum), 0.25);

    // Fallback architectural cyber-emblem if a track has no album cover.
    vec2 p = (suv - 0.5) * 2.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float ring1 = exp(-pow((r - (0.35 + 0.1 * uKick)) / 0.045, 2.0));
    float ring2 = exp(-pow((r - 0.65) / 0.03, 2.0)) * step(0.3, fract(a / 6.283185 * 8.0 + uBar * 0.25));
    float wave = exp(-abs(p.y - 0.25 * sin(p.x * 6.0 - uBeat * 3.14159) * (0.4 + 0.6 * uBass)) * 14.0);
    vec3 fallback = mix(uDeep * 0.2, uPalA * 0.35, 1.0 - r * 0.6)
                  + mix(uPalA, uPalW, 0.45) * (ring1 + wave * 0.8) * (0.9 + 0.6 * uKick)
                  + uPalB * ring2 * 1.1;

    vec3 screen = mix(fallback, washed * (0.85 + 0.3 * uKick), uHasCover);

    // Subtle live audio equalizer strip along the bottom edge of the LED facade!
    float bx = floor(suv.x * 16.0) / 15.0;
    float bVal = mix(uSub, uHigh, bx) * 0.24 * (0.5 + 0.5 * sin(bx * 18.0 + uBeat * 3.14));
    float eqBar = step(suv.y, bVal) * step(0.22, fract(suv.x * 16.0));
    screen += mix(uPalA, uPalC, bx) * eqBar * 0.65;

    // Authentic architectural LED pixel matrix + horizontal scanlines.
    vec2 led = fract(vec2(panelX * 48.0, vUv.y * 42.0));
    float dotMask = smoothstep(0.08, 0.25, led.x) * smoothstep(0.92, 0.75, led.x)
                  * smoothstep(0.10, 0.28, led.y) * smoothstep(0.90, 0.72, led.y);
    screen *= mix(0.65, 1.15, dotMask);

    // Glowing architectural bezel frame around each curved screen.
    float border = (smoothstep(0.075, 0.045, panelX) * smoothstep(0.025, 0.045, panelX)
                  + smoothstep(0.925, 0.955, panelX) * smoothstep(0.975, 0.955, panelX)
                  + smoothstep(0.07, 0.035, vUv.y) * smoothstep(0.015, 0.035, vUv.y)
                  + smoothstep(0.93, 0.965, vUv.y) * smoothstep(0.985, 0.965, vUv.y));
    vec3 col = screen * inScreen + mix(uPalA, uPalW, 0.35) * border * (0.65 + 0.65 * uKick);

    float blk = blackoutMask(tauOfWorldZ(worldZOf(vWorldPos.z)));
    col *= blk;
    float alpha = clamp(inScreen * 0.94 + border * 0.8, 0.0, 1.0) * blk;
    gl_FragColor = vec4(applyBayFog(col * uDim, vWorldPos), alpha);
}`;

// Vertical sky-piercing plasma pillar rising from the Megaspire tip into the storm clouds!
const PILLAR_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vUv = uv;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const PILLAR_FRAG = /* glsl */`
${GLSL_COMMON}
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
    float shock = radialDropShock(length(vec2(vWorldPos.x - riverX(uTravel), vWorldPos.z)));
    float power = (0.14 + 0.45 * uHeat + 0.65 * uBuild + 0.55 * uKick + 1.4 * shock) * blackoutMask(tauOfWorldZ(worldZOf(vWorldPos.z)));
    float fade = pow(1.0 - vUv.y, 1.5) * smoothstep(0.0, 0.08, vUv.y);
    vec3 col = mix(uPalA, uPalW, 0.4 + 0.35 * uKick) * fade * power;
    gl_FragColor = vec4(col * uDim, 1.0);
}`;

export class Citadel {
    constructor(globals) {
        this._blank = blankTexture();
        this.group = new THREE.Group();

        this.spireU = { ...globals, uFill: { value: 0 } };
        this.spireGeo = buildTwistedSpireGeometry();
        this.spireMat = new THREE.ShaderMaterial({
            vertexShader: SPIRE_VERT,
            fragmentShader: SPIRE_FRAG,
            uniforms: this.spireU,
        });
        this.ledU = { ...globals, uCover: { value: this._blank }, uHasCover: { value: 0 } };
        this.ledGeo = new THREE.CylinderGeometry(7.9, 9.2, 30, 48, 1, true);
        this.ledGeo.translate(0, 46, 0);
        this.ledMat = new THREE.ShaderMaterial({
            vertexShader: LED_VERT,
            fragmentShader: LED_FRAG,
            uniforms: this.ledU,
            transparent: true,
            depthWrite: false,
            side: THREE.FrontSide,
        });
        this.pillarU = { ...globals };
        this.pillarGeo = new THREE.CylinderGeometry(1.1, 2.2, 220, 16, 1, true);
        this.pillarGeo.translate(0, 154 + 110, 0);
        this.pillarMat = new THREE.ShaderMaterial({
            vertexShader: PILLAR_VERT,
            fragmentShader: PILLAR_FRAG,
            uniforms: this.pillarU,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
        });

        // Two active Waterfront Peninsula Citadels (current district + next district around the river bend!),
        // ALWAYS positioned 160 units away from every bridge and cleanly on alternating waterfront peninsulas!
        this.towers = [0, 1].map(() => {
            const g = new THREE.Group();
            const spire = new THREE.Mesh(this.spireGeo, this.spireMat);
            const led = new THREE.Mesh(this.ledGeo, this.ledMat);
            const pillar = new THREE.Mesh(this.pillarGeo, this.pillarMat);
            spire.frustumCulled = led.frustumCulled = pillar.frustumCulled = false;
            spire.renderOrder = 3;
            led.renderOrder = 6;
            pillar.renderOrder = 18;
            g.add(spire, led, pillar);
            this.group.add(g);
            return { g, led };
        });

        this._cover = null;
        this._url = null;
        this._disposed = false;
        this._loader = new THREE.TextureLoader();
        this._loader.setCrossOrigin('anonymous');
    }

    setCover(url) {
        if (this._disposed) return;
        if (url === this._url) return;
        this._url = url;
        const drop = () => {
            if (this._cover) this._cover.dispose();
            this._cover = null;
            this.ledU.uCover.value = this._blank;
            this.ledU.uHasCover.value = 0;
        };
        if (!url) {
            drop();
            return;
        }
        this._loader.load(url, (tex) => {
            if (this._disposed || url !== this._url) {
                tex.dispose();
                return;
            }
            drop();
            tex.colorSpace = THREE.NoColorSpace;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.generateMipmaps = true;
            this._cover = tex;
            this.ledU.uCover.value = tex;
            this.ledU.uHasCover.value = 1;
        }, undefined, () => {
            if (!this._disposed && url === this._url) drop();
        });
    }

    /** Place the two active Waterfront Peninsula Citadels cleanly along the navigating river! */
    update(travel, bar, interludeFill) {
        const k0 = Math.floor((travel - 90 - CITADEL_OFFSET) / BRIDGE_SPACING) + 1;
        this.towers.forEach((tw, i) => {
            const c = citadelPos(k0 + i);
            tw.g.position.set(c.x, 0, travel - c.z);
            tw.led.rotation.y = bar * 0.08 + (k0 + i) * 1.2;
        });
        this.spireU.uFill.value = interludeFill;
    }

    dispose() {
        this._disposed = true;
        this._url = null;
        if (this._cover) this._cover.dispose();
        this._cover = null;
        this.ledU.uCover.value = null;
        this.ledU.uHasCover.value = 0;
        this._blank.dispose();
        this.spireGeo.dispose();
        this.spireMat.dispose();
        this.ledGeo.dispose();
        this.ledMat.dispose();
        this.pillarGeo.dispose();
        this.pillarMat.dispose();
    }
}
