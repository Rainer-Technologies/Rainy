/**
 * Metropolis Kinetic 3D Lyrics — clean, borderless, per-character dancing typography
 * with 2-pass artifact-free shadow separation and 6 dynamic dance choreographies.
 *
 * Key architecture:
 *  - 2-Pass Shared-Geometry Rendering (Shadow/Glow Pass @ order N-1, Crisp Fill Pass @ order N):
 *    every letter's soft shadow merges cleanly BEHIND the entire word and can NEVER overlap
 *    or cast a dark seam onto an adjacent letter!
 *  - Per-character GPU instancing with native kerning + open tracking
 *  - 6 distinct musical dance choreographies rotating dynamically with song sections:
 *      0: rippleHop    (silky elastic piano-key wave)
 *      1: swingGroove  (rhythmic baseline pendulum & lateral groove sway)
 *      2: flipPop      (snappy 3D metallic Y-axis swivel & forward pop)
 *      3: stompDrop    (area-preserving squash & stretch impact slam on drops)
 *      4: ribbonFloat  (dreamy weightless 3D sinusoidal ribbon wave)
 *      5: staccatoStep (crisp beat-locked alternating kinetic staircase)
 *  - 6 dynamic per-letter kinetic transitions (waveCascade, elasticSlide,
 *    kineticFlip, dropBounce, vortexSwirl, windDrift)
 */
import { clamp, lerp, smooth, HELD } from '@rainy/lightshow';
import { THREE, GLSL_COMMON } from './glsl.js';

const DIST = 25.5;
const OUT_DUR = 0.28;
const ENTER_DELAY = 0.16;
const ENTER_DUR = 0.38;
const AD_TAIL = 0.95;
const FONT_PX = 104;

const TR_ID = {
    waveCascade: 0,
    elasticSlide: 1,
    kineticFlip: 2,
    dropBounce: 3,
    vortexSwirl: 4,
    windDrift: 5,
};
const TR_LIST = Object.keys(TR_ID);

const DANCE_ID = {
    rippleHop: 0,
    swingGroove: 1,
    flipPop: 2,
    stompDrop: 3,
    ribbonFloat: 4,
    staccatoStep: 5,
};

function pickKineticTransition(F, idx, last, still) {
    if (still) return idx % 2 ? 'windDrift' : 'waveCascade';
    const sec = (F.section && F.section.label) || 'verse';
    const genre = (F.profile && F.profile.genre) || 'pop';
    let pool;
    if (sec === 'drop') pool = ['vortexSwirl', 'elasticSlide', 'kineticFlip'];
    else if (sec === 'chorus') pool = ['elasticSlide', 'waveCascade', 'dropBounce', 'kineticFlip'];
    else if (sec === 'build') pool = ['kineticFlip', 'elasticSlide', 'vortexSwirl'];
    else if (sec === 'intro' || sec === 'outro' || sec === 'breakdown' || genre === 'chill' || genre === 'orchestral') {
        pool = ['windDrift', 'waveCascade'];
    } else {
        pool = ['waveCascade', 'dropBounce', 'elasticSlide', 'windDrift'];
    }
    let pick = pool[Math.abs(idx) % pool.length];
    if (pick === last && pool.length > 1) pick = pool[(Math.abs(idx) + 1) % pool.length];
    return pick;
}

function pickDanceStyle(F, idx, last, still) {
    if (still) return DANCE_ID.ribbonFloat;
    const sec = (F.section && F.section.label) || 'verse';
    const genre = (F.profile && F.profile.genre) || 'pop';
    let pool;
    if (sec === 'drop') pool = ['stompDrop', 'flipPop', 'staccatoStep'];
    else if (sec === 'chorus') pool = ['flipPop', 'rippleHop', 'swingGroove', 'stompDrop'];
    else if (sec === 'build') pool = ['staccatoStep', 'flipPop', 'rippleHop'];
    else if (sec === 'intro' || sec === 'outro' || sec === 'breakdown' || genre === 'chill' || genre === 'orchestral') {
        pool = ['ribbonFloat', 'rippleHop'];
    } else if (genre === 'hiphop' || genre === 'latin') {
        pool = ['swingGroove', 'staccatoStep', 'rippleHop'];
    } else {
        pool = ['rippleHop', 'swingGroove', 'flipPop', 'staccatoStep', 'ribbonFloat'];
    }
    let pick = pool[Math.abs(idx) % pool.length];
    if (pick === last && pool.length > 1) pick = pool[(Math.abs(idx) + 1) % pool.length];
    return DANCE_ID[pick];
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function splitGraphemes(str) {
    if (!str) return [];
    if (segmenter) {
        const out = [];
        for (const seg of segmenter.segment(str)) out.push(seg.segment);
        return out;
    }
    return Array.from(str);
}

// ============================================================================
// 1. Per-Character 6-Style Kinetic Dancing Shader (Shared by Shadow & Fill Passes)
// ============================================================================
const CHAR_VERT = /* glsl */`
${GLSL_COMMON}
attribute vec4 aRect;    // cx, cy, w, h (px units)
attribute vec4 aUv;      // u0, v0, u1, v1
attribute vec4 aChar;    // charStart, charEnd, lineOrder (0..1), held (0|1)
attribute vec4 aMeta;    // wordOrder (0..1), rowSign (-1|+1), charIdx, hash (0..1)

uniform float uIn, uOut, uInTr, uOutTr, uDance, uEm, uW, uH, uPlain, uStill, uPass;
varying vec2 vUv, vLocal;
varying vec4 vChar;
varying float vFade, vDance;

vec3 rotXYZ(vec3 p, float ax, float ay, float az) {
    float c = cos(ax), s = sin(ax);
    p.yz = vec2(c * p.y - s * p.z, s * p.y + c * p.z);
    c = cos(ay); s = sin(ay);
    p.xz = vec2(c * p.x + s * p.z, -s * p.x + c * p.z);
    c = cos(az); s = sin(az);
    p.xy = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    return p;
}

void main() {
    vec2 q = position.xy;
    float order = aChar.z;
    float rowSign = aMeta.y;
    float cIdx = aMeta.z;
    float hsh = aMeta.w;

    vec3 c = vec3(aRect.xy, 0.0);
    vec2 sc = vec2(1.0);
    float fade = 1.0, ax = 0.0, ay = 0.0, az = 0.0;
    float energy = 0.0;

    // ---- 6 DISTINCT MUSICAL PER-LETTER DANCE CHOREOGRAPHIES ----
    float age = uT - aChar.x;
    float live = step(0.0, age) * (1.0 - uPlain);
    float activeSpan = live * (1.0 - smoothstep(aChar.y, aChar.y + 0.36, uT));
    float motion = 1.0 - uStill;
    float tAge = max(age, 0.0);
    float alt = mod(cIdx, 2.0) > 0.5 ? 1.0 : -1.0;
    float beatPhase = fract(uBeat);
    float beatPulse = exp(-beatPhase * 4.5);

    if (live > 0.5 && motion > 0.01) {
        if (uDance < 0.5) {
            // 0: rippleHop — silky elastic piano-key spring wave across the word
            float sp = exp(-tAge * 6.5) * sin(tAge * 19.0);
            c.y += max(sp, -0.15 * exp(-tAge * 7.5)) * 0.25 * uEm * motion;
            c.z += max(sp, 0.0) * 0.35 * uEm * motion;
            az += sp * alt * 0.08 * motion;
            energy = max(sp, 0.0);
        } else if (uDance < 1.5) {
            // 1: swingGroove — rhythmic hip-hop / jazz pendulum & lateral sway locked to beat
            float sw = exp(-tAge * 4.2) * sin(tAge * 13.5);
            float groove = sin(uBeat * 3.14159 + cIdx * 0.45 * rowSign);
            c.y += (abs(sw) * 0.14 + beatPulse * 0.07 * (0.5 + 0.5 * alt)) * uEm * motion;
            c.x += sw * 0.055 * uEm * motion;
            az += (sw * alt * 0.15 + groove * 0.045 * activeSpan) * motion;
            energy = abs(sw) + 0.35 * beatPulse;
        } else if (uDance < 2.5) {
            // 2: flipPop — snappy 3D metallic Y-axis swivel & forward stage pop!
            float spin = exp(-tAge * 6.2) * sin(tAge * 12.5);
            float pop = exp(-tAge * 7.5) * sin(min(tAge, 0.28) * 11.2);
            ay += spin * 0.92 * alt * motion;
            c.z += pop * 0.65 * uEm * motion;
            c.y += pop * 0.16 * uEm * motion;
            energy = abs(spin) + pop;
        } else if (uDance < 3.5) {
            // 3: stompDrop — area-preserving squash & stretch slam on high-energy drops!
            float slam = exp(-tAge * 8.0);
            float rebound = exp(-tAge * 6.5) * sin(tAge * 21.0);
            // Vertical stretch on impact, slight narrow X so it NEVER touches neighboring letters!
            sc.y += (0.16 * rebound + 0.08 * uKick) * motion;
            sc.x -= (0.04 * max(rebound, 0.0)) * motion;
            c.z += (0.55 * slam + 0.25 * uKick) * uEm * motion;
            c.y += (0.12 * max(rebound, 0.0) + 0.06 * uKick) * uEm * motion;
            ax -= slam * 0.22 * motion;
            energy = slam + 0.5 * uKick;
        } else if (uDance < 4.5) {
            // 4: ribbonFloat — dreamy zero-gravity 3D sinusoidal silk ribbon
            float intro = smoothstep(0.0, 0.24, tAge);
            float wv = sin(uNow * 4.4 - cIdx * 0.48 + rowSign * 1.1);
            float wv2 = cos(uNow * 4.4 - cIdx * 0.48 + rowSign * 1.1);
            c.y += intro * (0.07 + 0.11 * wv) * uEm * motion;
            c.z += intro * (0.28 * wv2) * uEm * motion;
            ax += intro * wv2 * 0.14 * motion;
            az += intro * wv * 0.05 * motion;
            energy = intro * (0.4 + 0.4 * max(wv, 0.0));
        } else {
            // 5: staccatoStep — crisp beat-locked alternating staircase kinetic step!
            float stepWave = exp(-tAge * 7.5) * sin(tAge * 24.0);
            float beatAlt = sin(uBeat * 3.14159 + alt * 1.5708);
            float stepY = (0.19 * max(stepWave, 0.0) + 0.09 * smoothstep(0.1, 0.85, beatAlt) * (0.5 + 0.5 * uSnare));
            c.y += stepY * uEm * motion;
            c.z += alt * 0.18 * beatPulse * uEm * motion;
            az += alt * 0.09 * beatPulse * motion;
            energy = max(stepWave, 0.0) + 0.4 * beatPulse;
        }
    }

    // Extra soaring float wave on sustained / held vocal notes (applies smoothly in any style)
    float held = aChar.w * activeSpan;
    if (held > 0.01 && motion > 0.01) {
        float hwv = sin(uNow * 6.8 - cIdx * 0.55);
        c.y += held * (0.10 + 0.08 * hwv) * uEm * motion;
        az += held * cos(uNow * 6.8 - cIdx * 0.55) * 0.055 * motion;
        energy = max(energy, held * 0.85);
    }

    // ---- 6 DYNAMIC PER-LETTER ENTRANCE TRANSITIONS ----
    float inP = clamp(uIn, 0.0, 1.0);
    if (inP < 0.999) {
        float stagger = uInTr > 0.5 && uInTr < 1.5 ? (rowSign > 0.0 ? order : 1.0 - order) : order;
        float wIn = clamp(inP * 1.55 - stagger * 0.55, 0.0, 1.0);
        float inv = 1.0 - wIn;
        float e3 = inv * inv * inv;
        float overshoot = sin(wIn * 3.14159) * inv * 0.28 * motion;
        fade *= smoothstep(0.0, 0.34, wIn);

        if (uInTr < 0.5) {
            c.y += (-e3 * 1.9 + overshoot) * uEm;
            ax += e3 * 0.9 * motion;
            az += alt * e3 * 0.15 * motion;
        } else if (uInTr < 1.5) {
            c.x += rowSign * (e3 * 8.5 - overshoot * 0.8) * uEm;
            az -= rowSign * e3 * 0.24 * motion;
        } else if (uInTr < 2.5) {
            ax -= e3 * 1.5708;
            c.z += sin(e3 * 3.14159) * 0.7 * uEm;
            c.y -= e3 * 0.35 * uEm;
        } else if (uInTr < 3.5) {
            float bounce = abs(sin(wIn * 6.283)) * inv * inv * 0.38 * motion;
            c.y += (e3 * 2.5 + bounce) * uEm;
            az += (hsh - 0.5) * e3 * 0.45 * motion;
        } else if (uInTr < 4.5) {
            vec2 dir = normalize(c.xy + vec2((hsh - 0.5) * 8.0, 4.0));
            c.xy += dir * e3 * 3.2 * uEm;
            c.z -= e3 * 8.5 * uEm;
            ay += (hsh - 0.5) * e3 * 1.2 * motion;
        } else {
            c.x -= e3 * 2.4 * uEm;
            c.z -= (1.8 + hsh * 4.2) * e3 * uEm;
        }
    }

    // ---- 6 DYNAMIC PER-LETTER EXIT TRANSITIONS ----
    float outP = clamp(uOut, 0.0, 1.0);
    if (outP > 0.001) {
        float stagger = uOutTr > 0.5 && uOutTr < 1.5 ? (rowSign > 0.0 ? 1.0 - order : order) : order;
        float wOut = clamp(outP * 1.52 - stagger * 0.52, 0.0, 1.0);
        float e2 = wOut * wOut;
        float gone = (1.0 - wOut) * (1.0 - wOut);

        if (uOutTr < 0.5) {
            c.y += e2 * 2.3 * uEm;
            c.z -= e2 * 2.8 * uEm;
            ax -= e2 * 0.85 * motion;
        } else if (uOutTr < 1.5) {
            c.x -= rowSign * e2 * 9.5 * uEm;
            az += rowSign * e2 * 0.22 * motion;
        } else if (uOutTr < 2.5) {
            ax += e2 * 1.5708;
            c.y += e2 * 0.65 * uEm;
        } else if (uOutTr < 3.5) {
            c.y -= e2 * 3.0 * uEm;
            az += (hsh - 0.5) * e2 * 1.2 * motion;
        } else if (uOutTr < 4.5) {
            vec2 dir = normalize(c.xy + vec2((hsh - 0.5) * 10.0, 6.0));
            c.xy += dir * e2 * 4.4 * uEm;
            c.z += (0.5 + hsh) * e2 * 7.5 * uEm;
            az += (hsh - 0.5) * e2 * 1.1 * motion;
        } else {
            c.x += e2 * (3.2 + hsh * 3.6) * uEm;
            c.y += e2 * (1.1 + hsh * 1.4) * uEm;
            az += e2 * 0.45 * motion;
        }
        fade *= gone;
    }

    // Offset shadow pass very slightly behind in Z (strictly behind all fills!)
    vec3 p = vec3(q * aRect.zw * sc, uPass < 0.5 ? -0.04 * uEm : 0.0);
    p = rotXYZ(p, ax, ay, az) + c;

    vFade = clamp(fade, 0.0, 1.0);
    vDance = clamp(energy, 0.0, 1.0);
    vUv = mix(aUv.xy, aUv.zw, q + 0.5);
    vLocal = q + 0.5;
    vChar = aChar;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const CHAR_FRAG = /* glsl */`
${GLSL_COMMON}
uniform sampler2D uAtlas;
uniform float uAlpha, uPlain, uPass;
uniform vec3 uTint, uTintB;
varying vec2 vUv, vLocal;
varying vec4 vChar;
varying float vFade, vDance;

void main() {
    float k = uAlpha * vFade * mix(1.0, uDim, 0.85);
    if (k < 0.004) discard;

    // Baked channels: R = smooth soft drop-shadow, G = razor-sharp crisp glyph fill, B = soft neon glow
    vec4 tx = texture2D(uAtlas, vUv);
    float edgeMask = smoothstep(0.0, 0.14, vLocal.x) * smoothstep(1.0, 0.86, vLocal.x)
                   * smoothstep(0.0, 0.14, vLocal.y) * smoothstep(1.0, 0.86, vLocal.y);
    float shadow = tx.r * edgeMask;
    float fill = tx.g;
    float aura = tx.b * edgeMask;

    float s = vChar.x;
    float dur = max(0.04, vChar.y - s);
    float x = vLocal.x;

    float front = (uT - s) / dur * 1.12;
    float lit = mix(smoothstep(front + 0.14, front - 0.14, x), 1.0, uPlain);
    float age = max(uT - s, 0.0);
    float hot = lit * exp(-age / 0.28) * (1.0 - uPlain);
    float cue = smoothstep(0.35, 0.0, s - uT) * step(uT, s) * (1.0 - uPlain);
    vec3 accent = mix(uTint, uTintB, clamp(vChar.z * 0.85 + 0.15 * vLocal.y, 0.0, 1.0));

    if (uPass < 0.5) {
        // ---- PASS 0 (BACK): Unified Soft Shadow + Subtle Neon Aura BEHIND ALL LETTERS! ----
        // Never touches or darkens any neighboring letter's bright foreground fill!
        vec3 glowCol = accent * aura * lit * (0.28 + 0.36 * hot + 0.26 * vDance + 0.12 * uKick);
        float shA = shadow * mix(0.42, 0.62, lit);
        float a = clamp(shA + aura * lit * 0.14, 0.0, 0.82);
        gl_FragColor = vec4(glowCol * k, a * k);
    } else {
        // ---- PASS 1 (FRONT): 100% Pure, Razor-Sharp Letter Fill ONLY (Zero Contour Collision!) ----
        if (fill < 0.01) discard;
        vec3 unsungFill = mix(vec3(0.74, 0.80, 0.90), uTint, 0.14) * (0.62 + 0.22 * cue);
        vec3 sungFill = mix(vec3(1.0), accent, 0.08) * (1.02 + 0.36 * hot + 0.16 * vDance);
        vec3 col = mix(unsungFill, sungFill, lit) * fill;
        float a = mix(fill * 0.84, fill * 0.99, lit);
        gl_FragColor = vec4(col * k, a * k);
    }
}`;

// ============================================================================
// 2. Minimal Floating 4-Beat Dancing Light-Beads Countdown (Zero Boxes!)
// ============================================================================
const BEAD_VERT = /* glsl */`
varying vec2 vP;
void main() {
    vP = position.xy * 2.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BEAD_FRAG = /* glsl */`
${GLSL_COMMON}
uniform float uAlpha, uLit, uBeatFrac;
varying vec2 vP;

void main() {
    if (uAlpha < 0.005) discard;
    vec2 p = vec2(vP.x * 2.6, vP.y);
    vec3 col = vec3(0.0);
    float a = 0.0;

    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        float isLit = step(fi + 0.5, uLit);
        float current = step(abs(fi - (uLit - 1.0)), 0.1) * step(0.5, uLit);
        float bounce = current * sin(clamp(uBeatFrac * 2.2, 0.0, 1.0) * 3.14159) * 0.34;
        vec2 c = vec2(-1.35 + fi * 0.90, bounce);
        float d = length(p - c);
        float core = smoothstep(0.30, 0.20, d);
        float halo = exp(-d * d * 7.0);
        float shadow = smoothstep(0.58, 0.22, d) * 0.72;
        vec3 tone = mix(uPalA, uPalB, fi / 3.0);
        vec3 offC = vec3(0.68, 0.76, 0.86) * core * 0.42;
        vec3 onC = mix(tone, vec3(1.0), 0.65) * core * (1.45 + 0.75 * current) + tone * halo * 0.65;
        col += mix(offC, onC, isLit);
        a = max(a, max(mix(core * 0.52, core * 0.98, isLit), shadow + halo * isLit * 0.35));
    }

    gl_FragColor = vec4(col * uAlpha * mix(1.0, uDim, 0.8), a * uAlpha);
}`;

// ============================================================================
// Per-Character Typographic Atlas Builder (Native Kerning + Clean Tracking)
// ============================================================================
function typesetChars(words, { family, italic, maxEm, weight = 700, caps = false }) {
    const px = FONT_PX;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const track = px * (caps ? 0.045 : 0.025);
    const setFont = () => {
        ctx.font = `${italic ? 'italic ' : ''}${weight} ${px}px ${family}`;
    };
    setFont();

    const displayWords = words.map((w) => (caps ? w.text.toLocaleUpperCase() : w.text));
    const graphemesPerWord = displayWords.map(splitGraphemes);
    const measureTracked = (wStr, grs) => ctx.measureText(wStr).width + track * Math.max(0, grs.length - 1);
    const wordWidths = displayWords.map((t, i) => Math.max(8, measureTracked(t, graphemesPerWord[i])));
    const space = px * 0.38;
    const totalW = wordWidths.reduce((a, b) => a + b, 0) + space * Math.max(0, displayWords.length - 1);
    const rowCount = Math.max(1, Math.min(3, Math.ceil(totalW / (maxEm * px))));
    const targetW = totalW / rowCount;

    const rows = [[]];
    let acc = 0;
    displayWords.forEach((_, wi) => {
        const w = wordWidths[wi];
        const row = rows[rows.length - 1];
        if (row.length && rows.length < rowCount && acc + w * 0.5 > targetW) {
            rows.push([wi]);
            acc = w + space;
        } else {
            row.push(wi);
            acc += w + space;
        }
    });

    const rowWidth = (row) => row.reduce((a, wi) => a + wordWidths[wi], 0) + space * Math.max(0, row.length - 1);
    const widest = Math.max(px, ...rows.map(rowWidth));
    const lh = px * 1.28;
    const totalH = rows.length * lh;

    const pad = Math.ceil(px * 0.36);
    const cellH = Math.ceil(px * 1.72);
    const glyphCells = new Map();
    const glyphList = [];
    let ax = 0, ay = 0, aw = 4;

    const getCell = (ch, chW) => {
        const existing = glyphCells.get(ch);
        if (existing) return existing;
        const cw = Math.ceil(chW + pad * 2);
        if (ax > 0 && ax + cw > 2048) {
            ax = 0;
            ay += cellH + 2;
        }
        const cell = { ch, x: ax, y: ay, w: cw, chW };
        ax += cw + 2;
        aw = Math.max(aw, ax);
        glyphCells.set(ch, cell);
        glyphList.push(cell);
        return cell;
    };

    const chars = [];
    const wordCenters = [];
    let top = totalH * 0.5;
    rows.forEach((row, r) => {
        let wx = -rowWidth(row) * 0.5;
        const wy = top - lh * 0.5;
        for (const wi of row) {
            const wObj = words[wi];
            wordCenters[wi] = { x: wx + wordWidths[wi] * 0.5, y: wy };
            const graphemes = graphemesPerWord[wi];
            const gLen = Math.max(1, graphemes.length);
            let prefix = '';
            let prevX = 0;
            graphemes.forEach((ch, ci) => {
                prefix += ch;
                const nextX = ctx.measureText(prefix).width;
                const adv = Math.max(4, nextX - prevX);
                const cell = getCell(ch, adv);
                const t0 = lerp(wObj.s, wObj.e, (ci / gLen) * 0.82);
                const t1 = lerp(wObj.s, wObj.e, (ci + 1) / gLen);
                chars.push({
                    x: wx + prevX + ci * track + adv * 0.5,
                    y: wy,
                    w: cell.w,
                    h: cellH,
                    cell,
                    s: t0,
                    e: Math.max(t1, t0 + 0.04),
                    held: wObj.e - wObj.s >= HELD ? 1 : 0,
                    wordIdx: wi,
                    row: r,
                });
                prevX = nextX;
            });
            wx += wordWidths[wi] + space;
        }
        top -= lh;
    });

    canvas.width = Math.min(2048, Math.max(4, aw));
    canvas.height = Math.min(2048, Math.max(4, ay + cellH));
    setFont();
    ctx.textBaseline = 'alphabetic';
    ctx.globalCompositeOperation = 'lighter';

    for (const cell of glyphList) {
        if (cell.y + cellH > canvas.height) continue;
        const drawX = cell.x + pad;
        const drawY = cell.y + px * 1.18;

        // Red channel: clean tight soft drop-shadow (drawn ONLY in Back Pass 0!)
        ctx.save();
        ctx.shadowColor = '#f00';
        ctx.shadowBlur = px * 0.12;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = px * 0.03;
        ctx.fillStyle = '#f00';
        ctx.fillText(cell.ch, drawX, drawY);
        ctx.restore();

        // Blue channel: delicate neon aura (drawn ONLY in Back Pass 0!)
        ctx.save();
        ctx.shadowColor = '#00f';
        ctx.shadowBlur = px * 0.09;
        ctx.fillStyle = '#00f';
        ctx.fillText(cell.ch, drawX, drawY);
        ctx.restore();

        // Green channel: razor-sharp crisp glyph core (drawn ONLY in Front Pass 1!)
        ctx.fillStyle = '#0f0';
        ctx.fillText(cell.ch, drawX, drawY);
    }

    const invW = 1 / canvas.width;
    const invH = 1 / canvas.height;
    for (const ch of chars) {
        ch.u0 = ch.cell.x * invW;
        ch.u1 = (ch.cell.x + ch.cell.w) * invW;
        ch.v0 = Math.max(0, 1 - (ch.cell.y + cellH) * invH);
        ch.v1 = Math.max(0, 1 - ch.cell.y * invH);
    }

    return { canvas, w: widest + pad * 2, h: totalH, chars, wordCenters };
}

/**
 * 2-Pass Per-Character Kinetic TextLine (Shadow/Glow Pass behind + Razor-Sharp Fill Pass on top).
 * Exported as TextLine for both lyrics and opening track title card.
 */
export class TextLine {
    constructor(globals, words, style = {}) {
        const safeWords = words && words.length ? words : [{ text: ' ', s: 0, e: 0 }];
        const set = typesetChars(safeWords, style);
        this.w = set.w;
        this.h = set.h;
        this.words = safeWords.map((w, i) => ({
            s: w.s, e: w.e, held: w.e - w.s >= HELD,
            x: set.wordCenters[i] ? set.wordCenters[i].x : 0,
            y: set.wordCenters[i] ? set.wordCenters[i].y : 0,
        }));

        const tex = this.texture = new THREE.CanvasTexture(set.canvas);
        tex.colorSpace = THREE.NoColorSpace;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;

        const total = Math.max(1, set.chars.length);
        const quad = new THREE.PlaneGeometry(1, 1);
        const geo = this.geometry = new THREE.InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.getAttribute('position'));

        const rect = new Float32Array(total * 4);
        const uv = new Float32Array(total * 4);
        const chAttr = new Float32Array(total * 4);
        const meta = new Float32Array(total * 4);
        const wCount = Math.max(1, safeWords.length - 1);

        set.chars.forEach((it, i) => {
            const lineOrder = total > 1 ? i / (total - 1) : 0.5;
            rect.set([it.x, it.y, it.w, it.h], i * 4);
            uv.set([it.u0, it.v0, it.u1, it.v1], i * 4);
            chAttr.set([it.s, it.e, lineOrder, it.held], i * 4);
            meta.set([it.wordIdx / wCount, it.row % 2 ? -1 : 1, i, ((i + 1) * 0.618034) % 1], i * 4);
        });

        geo.setAttribute('aRect', new THREE.InstancedBufferAttribute(rect, 4));
        geo.setAttribute('aUv', new THREE.InstancedBufferAttribute(uv, 4));
        geo.setAttribute('aChar', new THREE.InstancedBufferAttribute(chAttr, 4));
        geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(meta, 4));
        geo.instanceCount = set.chars.length;

        // Shared uniforms: updating `this.uniforms.*` moves both shadow & fill passes in exact lockstep!
        this.uniforms = {
            ...globals,
            uAtlas: { value: tex },
            uAlpha: { value: 1 },
            uPlain: { value: style.plain ? 1 : 0 },
            uStill: { value: 0 },
            uDance: { value: 0 },
            uTint: { value: new THREE.Vector3(0, 0.9, 1) },
            uTintB: { value: new THREE.Vector3(1, 0.25, 0.78) },
            uIn: { value: 1 },
            uOut: { value: 0 },
            uInTr: { value: 0 },
            uOutTr: { value: 0 },
            uEm: { value: FONT_PX },
            uW: { value: set.w },
            uH: { value: set.h },
        };

        const matOpts = {
            vertexShader: CHAR_VERT,
            fragmentShader: CHAR_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: false,
            side: THREE.DoubleSide,
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor,
        };

        this.shadowMat = new THREE.ShaderMaterial({ ...matOpts, uniforms: { ...this.uniforms, uPass: { value: 0 } } });
        this.fillMat = new THREE.ShaderMaterial({ ...matOpts, uniforms: { ...this.uniforms, uPass: { value: 1 } } });

        this.shadowMesh = new THREE.Mesh(geo, this.shadowMat);
        this.shadowMesh.frustumCulled = false;
        this.fillMesh = new THREE.Mesh(geo, this.fillMat);
        this.fillMesh.frustumCulled = false;

        this.mesh = new THREE.Group();
        this.mesh.add(this.shadowMesh, this.fillMesh);
        this.setOrder(80);
    }

    setOrder(order) {
        this.shadowMesh.renderOrder = order - 1;
        this.fillMesh.renderOrder = order;
    }

    place(x, y, z, unit, yaw = 0, pitch = 0) {
        this.mesh.position.set(x, y, z);
        this.mesh.rotation.set(pitch, yaw, 0);
        this.mesh.scale.setScalar(unit);
    }

    tint(a, b) {
        this.uniforms.uTint.value.copy(a);
        this.uniforms.uTintB.value.copy(b || a);
    }

    dispose() {
        this.mesh.removeFromParent();
        this.geometry.dispose();
        this.shadowMat.dispose();
        this.fillMat.dispose();
        const img = this.texture?.image;
        if (img) {
            img.width = 0;
            img.height = 0;
        }
        if (this.texture) {
            this.texture.image = null;
            this.texture.dispose();
        }
        if (this.uniforms?.uAtlas) this.uniforms.uAtlas.value = null;
    }
}

// ============================================================================
// Main Metropolis Kinetic Lyrics Stage
// ============================================================================
export class MetropolisLyrics {
    constructor(globals, timeline, family) {
        this.globals = globals;
        this.timeline = timeline;
        this.family = family || 'system-ui, sans-serif';
        this._version = timeline.version;
        this.frame = new THREE.Group();
        this.frame.visible = false;
        this.visible = false;
        this.alpha = 0;
        this.interlude = 0;
        this.progress = 0;
        this.focus = null;
        this.onset = null;
        this.cue = null;
        this.busy = 0;
        this._it = 0;
        this._interOn = false;
        this._words = 0;
        this._lastTr = '';
        this._lastDance = '';
        this._top = 0;
        this._v = new THREE.Vector3();
        this._roll = new THREE.Quaternion();
        this._axis = new THREE.Vector3(0, 0, 1);

        // Minimal floating 4-beat dancing light-beads (no box, no frame)
        this.beadGeo = new THREE.PlaneGeometry(1, 1);
        this.beadU = {
            ...globals,
            uAlpha: { value: 0 },
            uLit: { value: 0 },
            uBeatFrac: { value: 0 },
        };
        this.beadMesh = new THREE.Mesh(this.beadGeo, new THREE.ShaderMaterial({
            vertexShader: BEAD_VERT,
            fragmentShader: BEAD_FRAG,
            uniforms: this.beadU,
            transparent: true,
            depthWrite: false,
            depthTest: false,
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor,
        }));
        this.beadMesh.renderOrder = 84;
        this.beadMesh.frustumCulled = false;
        this.beadMesh.visible = false;
        this.frame.add(this.beadMesh);

        this._reset();
    }

    get ready() {
        return this.timeline.ready;
    }

    _reset() {
        for (const key of ['_cur', '_next', '_old']) {
            if (this[key]) this[key].line.dispose();
            this[key] = null;
        }
        if (this._adlibs) for (const a of this._adlibs.values()) a.dispose();
        this._adlibs = new Map();
        this.idx = -2;
        this._lastWord = -1;
        this._lastTr = '';
        this._lastDance = '';
        this.focus = null;
        this._it = 0;
        this._interOn = false;
    }

    sync() {
        if (this._version === this.timeline.version) return;
        this._version = this.timeline.version;
        this._reset();
    }

    show(on) {
        this.visible = !!on;
    }

    _make(i, maxEm, hotSection) {
        const line = new TextLine(this.globals, this.timeline.lines[i].words, {
            family: this.family,
            maxEm,
            caps: hotSection,
            weight: hotSection ? 800 : 700,
        });
        line.mesh.visible = false;
        this.frame.add(line.mesh);
        return { i, line };
    }

    update(S, camera, view) {
        const { F, t, dt } = S;
        const G = this.globals;
        this.onset = null;
        this.cue = null;
        this.sync();

        this.alpha = lerp(this.alpha, this.visible && this.ready ? 1 : 0, 1 - Math.exp(-dt / 0.24));
        if (this.alpha < 0.01 || !this.ready) {
            this.frame.visible = false;
            this.focus = null;
            this.busy = 0;
            if ((!this.visible || !this.ready) && (this._cur || this._next || this._old || this._adlibs.size > 0)) this._reset();
            return;
        }
        this.frame.visible = true;
        const tl = this.timeline;
        const secLabel = (F.section && F.section.label) || 'verse';
        const hotSection = secLabel === 'chorus' || secLabel === 'drop';
        const still = view.still ? 1 : 0;

        // Level cleanly with the horizon so text stays effortlessly readable even during wild camera sweeps
        const cam = camera;
        cam.updateMatrixWorld();
        const fwd = this._v.set(0, 0, -1).applyQuaternion(cam.quaternion);
        this.frame.position.copy(cam.position).addScaledVector(fwd, DIST);
        const roll = Math.atan2(cam.matrixWorld.elements[1], cam.matrixWorld.elements[5]);
        this.frame.quaternion.copy(cam.quaternion).multiply(this._roll.setFromAxisAngle(this._axis, -roll * (still ? 0.95 : 0.78)));
        this.frame.updateMatrixWorld(true);

        const hh = DIST * Math.tan((cam.fov * Math.PI) / 360);
        const hw = hh * cam.aspect;
        const maxEm = clamp(cam.aspect * 6.4, 5.2, 12.5);

        // ---- Line switching, dynamic transition & rotating dance choreography ----
        const idx = tl.lineIndex(t);
        if (idx !== this.idx) {
            const forward = idx === this.idx + 1;
            if (this._old) this._old.line.dispose();
            this._old = null;
            let tr = '';
            if (this._cur && forward && !tl.lines[this._cur.i].blank) {
                tr = idx >= 0 ? (this._lastTr = pickKineticTransition(F, idx, this._lastTr, view.still)) : 'windDrift';
                this._old = { ...this._cur, tr, at: tl.lines[idx].on, top: this._top };
                this._old.line.setOrder(78);
                if (tr === 'vortexSwirl') this.cue = { type: 'slam' };
            } else if (this._cur) {
                this._cur.line.dispose();
            }

            const promoted = forward && this._next && this._next.i === idx;
            if (this._next && !promoted) this._next.line.dispose();
            this._cur = idx >= 0 ? (promoted ? this._next : this._make(idx, maxEm, hotSection)) : null;
            if (this._cur) {
                this._cur.wait = this._old ? ENTER_DELAY : 0;
                this._cur.inTr = tr || TR_LIST[Math.abs(idx) % TR_LIST.length];
                const danceId = pickDanceStyle(F, idx, this._lastDance, view.still);
                this._lastDance = Object.keys(DANCE_ID)[danceId] || '';
                this._cur.dance = danceId;
                this._cur.line.setOrder(80);
            }
            this._next = idx + 1 < tl.lines.length ? this._make(idx + 1, maxEm, hotSection) : null;
            this.idx = idx;
            this._lastWord = -1;
        }

        const beat = F.period || 0.5;
        const line = idx >= 0 ? tl.lines[idx] : null;
        const nextLine = tl.lines[idx + 1] || null;
        const resting = tl.resting(t, idx);
        const gap = nextLine ? nextLine.t0 - t : Infinity;
        const br = tl.breakAt(t, idx);
        const wantBreak = br && br.b - t > beat * 4 ? 1 : 0;
        this._it = F.jumped ? wantBreak : this._it + (wantBreak - this._it) * (1 - Math.exp(-dt * 4));
        this.interlude = this._it;
        if (wantBreak === 1 && !this._interOn) this.cue = { type: 'break' };
        this._interOn = wantBreak === 1;
        this.progress = br && Number.isFinite(br.b) ? clamp((t - br.a) / Math.max(0.1, br.b - br.a - beat * 5), 0, 1) : 0;

        // Safe-area vertical framing (completely borderless in open 3D air)
        const present = this.alpha * (1 - 0.92 * this._it);
        const floor = (-1 + 2 * view.bottom) * hh + 0.08 * hh;
        const ceil = 0.64 * hh;
        const cy = lerp(floor, ceil, 0.46);

        const fit = (rec) => Math.min((0.18 * hh) / FONT_PX, (hw * 2 * 0.78) / rec.line.w, ((ceil - floor) * 0.78) / rec.line.h);
        const cur = this._cur;
        const shown = !!cur && !line.blank;
        const unit = cur ? fit(cur) : 0;
        const curH = shown ? cur.line.h * unit : 0;
        this._top = cy + curH * 0.5;

        const adTop = Math.max(this._top, this._old ? this._old.top : -1e3);
        this._adTop = F.jumped || this._adTop === undefined ? adTop : lerp(this._adTop, adTop, 1 - Math.exp(-dt * (adTop > this._adTop ? 24 : 6)));

        let enter = 1;
        if (cur && shown) {
            const L = tl.lines[cur.i];
            enter = clamp((t - L.on - cur.wait) / ENTER_DUR, 0, 1);
            const through = clamp((t - L.on) / Math.max(1, L.end - L.on + 0.6), 0, 1);
            const dir = cur.i & 1 ? -1 : 1;
            const yaw = still ? 0 : dir * lerp(0.08, -0.05, smooth(through));

            cur.line.mesh.visible = true;
            cur.line.place(0, cy, 0, unit, yaw, still ? 0 : -0.025);
            cur.line.mesh.updateMatrixWorld(true);

            const u = cur.line.uniforms;
            u.uIn.value = enter;
            u.uInTr.value = TR_ID[cur.inTr] ?? 0;
            u.uOut.value = 0;
            u.uDance.value = cur.dance ?? 0;
            u.uStill.value = still;
            u.uAlpha.value = present * (resting ? 0.48 : 1);
            cur.line.tint(G.uPalA.value, G.uPalB.value);
        } else if (cur) {
            cur.line.mesh.visible = false;
        }

        if (this._next) this._next.line.mesh.visible = false;

        // ---- Outgoing line kinetic exit ----
        if (this._old) {
            const rec = this._old;
            const o = (t - rec.at) / OUT_DUR;
            if (o >= 1 || o < 0) {
                rec.line.dispose();
                this._old = null;
            } else {
                const u = rec.line.uniforms;
                u.uOut.value = o;
                u.uOutTr.value = TR_ID[rec.tr] ?? 0;
                u.uStill.value = still;
                u.uAlpha.value = present;
                rec.line.mesh.visible = true;
            }
        }

        // ---- Active-word 3D focus for Citadel tower spotlights & onset sparks ----
        let active = -1, started = -1;
        if (shown) {
            const ws = cur.line.words;
            for (let k = 0; k < ws.length; k++) if (t >= ws[k].s) active = k;
            if (active > this._lastWord && active >= 0) {
                if (!F.jumped && active === this._lastWord + 1) started = active;
                this._words++;
                this._lastWord = active;
            }
            let k = active, strength = 0.45;
            if (active >= 0 && t < ws[active].e) strength = 1;
            else if (active + 1 < ws.length) { k = active + 1; strength = 0.7; }
            if (k < 0) k = 0;
            const w = ws[k];
            const pos = this._v.set(w.x, w.y, 0).applyMatrix4(cur.line.mesh.matrixWorld);
            const s = strength * present * smooth(enter) * (resting ? 0.35 : 1);
            if (!this._focus) this._focus = { x: pos.x, y: pos.y, z: pos.z };
            const f = this._focus;
            const glide = F.jumped ? 1 : 1 - Math.exp(-dt * 14);
            f.x = lerp(f.x, pos.x, glide);
            f.y = lerp(f.y, pos.y, glide);
            f.z = lerp(f.z, pos.z, glide);
            this.focus = s > 0.03 ? {
                x: f.x, y: f.y, z: f.z, strength: s,
                flip: (this._words & 1) === 1,
                held: w.held && strength === 1,
            } : null;
            if (started >= 0) {
                this.onset = {
                    x: pos.x, y: pos.y, z: pos.z, held: w.held,
                    hit: F.pulse.k > 0.4 || F.pulse.s > 0.4,
                    strong: F.bands.rms > 0.58,
                };
            }
        } else {
            this.focus = null;
        }

        // ---- Minimal Floating 4-Beat Dancing Light-Beads Countdown ----
        const countOn = !!(resting && nextLine && gap < beat * 4 + 0.05 && (!line || nextLine.t0 - line.end > 2.6));
        if (countOn && this.alpha > 0.05) {
            const beatsIn = clamp((beat * 4 - gap) / beat, 0, 4);
            const litBeads = Math.min(4, Math.floor(beatsIn) + 1);
            this.beadMesh.visible = true;
            this.beadMesh.position.set(0, cy, 0);
            const bh = 0.11 * hh;
            this.beadMesh.scale.set(bh * 2.6, bh, 1);
            this.beadU.uAlpha.value = this.alpha;
            this.beadU.uLit.value = litBeads;
            this.beadU.uBeatFrac.value = beatsIn % 1;
        } else {
            this.beadMesh.visible = false;
        }

        this.busy = Math.max(shown ? cur.line.uniforms.uAlpha.value : 0, this._updateAdlibs(t, hw, hh, present, still));
    }

    _updateAdlibs(t, hw, hh, present, still) {
        const list = this.timeline.adlibs;
        const G = this.globals;
        let shown = 0;
        for (let i = 0; i < list.length; i++) {
            const a = list[i];
            const live = t >= a.s - 0.22 && t <= a.e + AD_TAIL;
            let rec = this._adlibs.get(i);
            if (live && !rec) {
                rec = new TextLine(this.globals, a.words, {
                    family: this.family, maxEm: 10, italic: true, weight: 600,
                });
                rec.setOrder(82);
                this.frame.add(rec.mesh);
                this._adlibs.set(i, rec);
            } else if (!live && rec) {
                rec.dispose();
                this._adlibs.delete(i);
                continue;
            }
            if (!rec) continue;
            const unit = Math.min((0.075 * hh) / FONT_PX, (hw * 0.65) / rec.w);
            const h = rec.h * unit;
            const side = a.k % 2 ? -1 : 1;
            const row = (a.k >> 1) % 2;
            const gone = clamp((t - a.e) / AD_TAIL, 0, 1);
            const y = Math.min(this._adTop + 0.06 * hh + h * 0.5 + row * h * 1.1, 0.84 * hh) + gone * 0.08 * hh;
            rec.place(side * hw * 0.42, y, -1.2 - 1.5 * gone, unit, -side * (still ? 0.04 : 0.12));
            rec.tint(G.uPalB.value, G.uPalC.value);
            rec.uniforms.uIn.value = clamp((t - a.s + 0.22) / 0.30, 0, 1);
            rec.uniforms.uInTr.value = TR_ID.waveCascade;
            rec.uniforms.uOut.value = 0;
            rec.uniforms.uDance.value = DANCE_ID.ribbonFloat;
            rec.uniforms.uStill.value = still;
            rec.uniforms.uAlpha.value = present * 0.85 * (1 - gone);
            shown = Math.max(shown, rec.uniforms.uAlpha.value);
        }
        return shown;
    }

    dispose() {
        this._reset();
        this.frame.removeFromParent();
        this.beadGeo.dispose();
        this.beadMesh.material.dispose();
    }
}
