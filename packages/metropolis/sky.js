/**
 * Metropolis 360° Nocturnal Bay Sky & Storm Cloud Deck.
 *
 * Completely original 360° nocturnal atmosphere — zero horizon sun/moon disc:
 *  - Deep starry midnight zenith above a layered storm cloud deck
 *  - Cloud undersides lit radially from below by the island's neon light pollution
 *  - 360° distant coastal mountain range & twinkling across-the-bay shoreline lights
 *  - Dramatic forked/sheet storm cloud lightning crackling on drop snares
 */
import { THREE, GLSL_NOISE, GLSL_COMMON } from './glsl.js';

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
}`;

const FRAG = /* glsl */`
#define FBM_OCTAVES SKY_OCTAVES
${GLSL_NOISE}
${GLSL_COMMON}
varying vec3 vDir;
uniform float uStars, uClouds, uLightning, uEnergy;

void main() {
    vec3 d = normalize(vDir);
    float el = d.y;
    float az = atan(d.x, -d.z);

    // Deep velvety nocturnal indigo zenith blending into moody neon coastal horizon mist.
    vec3 nightTop = uDeep * 0.028 + vec3(0.002, 0.004, 0.011);
    vec3 col = mix(uHorizon * 0.17, nightTop, smoothstep(-0.04, 0.45, el));

    // Soft 360° horizon atmospheric band.
    float hzBand = exp(-abs(el) * 8.0);
    col += uHorizon * hzBand * (0.20 + 0.30 * uRms + 0.22 * uBuild);

    // 360° distant coastal mountains + delicate pinpoint across-the-bay shoreline lights.
    float ridge1 = 0.012 + 0.026 * fbm(vec2(az * 3.2 + 4.1, 1.5));
    float ridge2 = 0.006 + 0.015 * vnoise(vec2(az * 9.5, 2.7));
    float mtnH = max(ridge1, ridge2);
    float inMtn = smoothstep(mtnH + 0.008, mtnH - 0.004, el) * smoothstep(-0.02, 0.004, el);
    col = mix(col, mix(uDeep * 0.04, uHorizon * 0.14, 0.45), inMtn * 0.72);

    float shoreBand = exp(-pow((el - 0.003) / 0.0022, 2.0));
    float shoreCell = floor(az * 420.0);
    float shoreF = abs(fract(az * 420.0) - 0.5);
    float shoreLit = step(0.68, hash11(shoreCell * 1.91)) * smoothstep(0.32, 0.06, shoreF) * smoothstep(0.001, 0.01, mtnH - el);
    vec3 shoreCol = mix(vec3(1.0, 0.72, 0.38), uPalA, step(0.65, hash11(shoreCell * 5.3)));
    col += shoreCol * shoreBand * shoreLit * (0.35 + 0.35 * sin(uNow * 1.6 + shoreCell)) * 0.55;

    float up = smoothstep(0.0, 0.26, el);
    // Perspective cloud deck drifting across the stormy midnight sky.
    vec2 cloudUv = d.xz / (max(el, 0.055) + 0.15);
    vec2 drift = vec2(uNow * 0.016, -uNow * 0.028);
    float c1 = fbm(cloudUv * 0.52 + drift);
    float c2 = fbm(cloudUv * 1.2 + vec2(c1 * 1.45, -uNow * 0.018));
    float cloud = smoothstep(0.30, 0.82, c2) * up * uClouds;

    // Crisp starfield visible through high rifts between clouds.
    vec2 sp = vec2(az, asin(clamp(el, -1.0, 1.0))) * 78.0;
    vec2 sid = floor(sp);
    float sh = hash21(sid);
    vec2 sf = fract(sp) - 0.5 - (hash22(sid + 4.3) - 0.5) * 0.68;
    float star = step(0.935, sh) * smoothstep(0.15, 0.0, length(sf));
    star *= 0.35 + 0.65 * (0.5 + 0.5 * sin(uNow * (0.9 + 3.2 * sh) + sh * 55.0)) + 1.6 * uHat * step(0.975, sh);
    col += mix(vec3(0.92, 0.96, 1.0), uPalW, 0.45) * star * uStars * up * (1.0 - 0.88 * cloud);

    // Cloud undersides glow with the radial neon light pollution from the metropolis below!
    float underlit = exp(-max(el, 0.0) * 2.8) * (0.32 + 0.82 * uEnergy + 0.38 * uKick);
    vec3 cloudLit = mix(uPalA, uPalB, smoothstep(0.32, 0.72, c1));
    col = mix(col, uDeep * 0.035, cloud * 0.45);
    col += mix(uHorizon, cloudLit, 0.62) * cloud * (0.12 + 0.62 * underlit) * blackoutMask(uT);

    // High-altitude atmospheric aurora mist over serene sections.
    float calm = smoothstep(0.42, 0.16, uHeat);
    if (calm > 0.02) {
        float veil = smoothstep(0.08, 0.32, el) * smoothstep(0.75, 0.25, el);
        float rib = vnoise(vec2(az * 16.0 + c1 * 5.0, uNow * 0.08));
        col += mix(uPalC, uPalB, c1) * veil * rib * calm * 0.28;
    }

    // Storm cloud sheet & vein lightning crackling during drops.
    if (uLightning > 0.01) {
        float cell = fbm(cloudUv * 0.95 + floor(uNow * 10.0) * 4.1);
        float flash = smoothstep(0.45, 0.78, cell) * up * (0.35 + 0.65 * cloud);
        col += mix(uPalW, vec3(0.84, 0.92, 1.0), 0.45) * uLightning * flash * 1.9;
    }

    gl_FragColor = vec4(col * uDim, 1.0);
}`;

export class Sky {
    constructor(globals) {
        this.uniforms = {
            ...globals,
            uStars: { value: 0.7 },
            uClouds: { value: 0.82 },
            uLightning: { value: 0 },
            uEnergy: { value: 0.5 },
        };
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            uniforms: this.uniforms,
            defines: { SKY_OCTAVES: 5 },
            side: THREE.BackSide,
            depthTest: false,
            depthWrite: false,
        });
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 20), this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = -100;
    }

    setQuality(tier) {
        const octaves = tier === 0 ? 5 : tier === 1 ? 4 : 3;
        if (this.material.defines.SKY_OCTAVES === octaves) return;
        this.material.defines.SKY_OCTAVES = octaves;
        this.material.needsUpdate = true;
    }

    follow(camera) {
        this.mesh.position.copy(camera.position);
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
