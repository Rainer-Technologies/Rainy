/**
 * The window of the first-run setup: a fogged pane at night with the city out
 * of focus behind it, rain running down it, and a finger that writes on it.
 *
 *   lights   the city, painted once; each channel is a kind of light (accent,
 *            street, white), so the accent colour can change live
 *   mask     where the fog has been wiped: by writing, by the pointer and by
 *            the drops that run down. It slowly fogs up again
 *   drops    simulated here, drawn as GL points that refract the lights
 *
 * Without WebGL it does nothing and the page keeps its CSS background.
 */
import { cssColorToHex } from '../theme/color.js';
import { fit, write } from './handwriting.js';

const LIGHTS_W = 1024;
const LIGHTS_H = 576;
const MASK_MAX_W = 960;
const MAX_DROPS = 620;
const DROP_FLOATS = 6;
const WRITE_SPEED = 1500;          // px of finger travel per second
const DEFAULT_ACCENT = [0.24, 0.49, 0.77];

// What both programs need to look at the city through the glass.
const SHARED = `
precision highp float;
uniform sampler2D uLights, uHaze;
uniform vec2 uRes, uShift;
uniform float uTime, uBeat, uSweep, uSweepAmount;
uniform vec3 uAccent;

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// object-fit: cover for the painted city.
vec2 cover(vec2 uv) {
    float want = uRes.x / uRes.y, have = ${(LIGHTS_W / LIGHTS_H).toFixed(4)};
    vec2 s = want > have ? vec2(1.0, have / want) : vec2(want / have, 1.0);
    return (uv - vec2(0.5, 0.42)) * s * 0.96 + vec2(0.5, 0.42) + uShift;
}

vec3 tint(vec3 m) {
    return uAccent * m.r * 1.25
         + vec3(1.0, 0.62, 0.28) * m.g
         + mix(vec3(0.80, 0.90, 1.0), uAccent + 0.35, 0.3) * m.b;
}

vec3 night(vec2 uv) {
    vec3 low = vec3(0.030, 0.040, 0.062) + uAccent * 0.045;
    vec3 high = vec3(0.012, 0.015, 0.026);
    return mix(low, high, smoothstep(0.25, 1.0, uv.y));
}

// A car going by: a wide warm light that crosses low in the street.
vec3 car(vec2 uv) {
    float dx = (uv.x - uSweep) * 2.6, dy = (uv.y - 0.30) * 3.2;
    return vec3(1.0, 0.86, 0.66) * exp(-dx * dx - dy * dy) * uSweepAmount;
}

vec3 city(vec2 uv) {
    vec2 at = cover(uv);
    vec3 m = texture2D(uLights, at).rgb;
    float twinkle = 0.88 + 0.12 * sin(uTime * 1.1 + at.x * 61.0) * sin(uTime * 0.7 + at.y * 37.0 + at.x * 23.0);
    return night(uv) + tint(m) * twinkle * (1.0 + uBeat * 0.22) + car(uv) * 0.5;
}
`;

const QUAD_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const QUAD_FS = `${SHARED}
uniform sampler2D uMask;
uniform vec2 uMaskTexel;
uniform float uFog;
varying vec2 vUv;

float wiped(vec2 uv) { return smoothstep(0.10, 0.62, texture2D(uMask, uv).a); }

// Rain falling outside, between the glass and the city.
float rain(vec2 uv, float columns, float speed) {
    uv.x += uv.y * 0.05;
    float column = floor(uv.x * columns);
    vec2 g = vec2(uv.x * columns, uv.y * 1.7 + uTime * speed + hash(vec2(column, 3.0)) * 17.0);
    float h = hash(floor(g));
    vec2 f = fract(g);
    float x = abs(f.x - 0.5 - (h - 0.5) * 0.7);
    return smoothstep(0.09, 0.0, x) * smoothstep(0.0, 0.3, f.y) * smoothstep(0.75, 0.3, f.y) * step(0.62, h);
}

void main() {
    vec2 uv = vUv;
    float w = wiped(uv);
    vec2 e = uMaskTexel * 2.0;
    vec2 slope = vec2(wiped(uv + vec2(e.x, 0.0)) - wiped(uv - vec2(e.x, 0.0)),
                      wiped(uv + vec2(0.0, e.y)) - wiped(uv - vec2(0.0, e.y)));

    vec3 haze = tint(texture2D(uHaze, cover(uv)).rgb);
    // Water gathers at the edge of a stroke and bends what is behind it.
    vec3 scene = city(uv + slope * 0.02);
    float aspect = uRes.x / uRes.y;
    float falling = rain(vec2(uv.x * aspect, uv.y), 46.0, 2.1) * 0.55 + rain(vec2(uv.x * aspect, uv.y), 90.0, 3.0) * 0.3;
    scene += (haze * 0.5 + 0.05) * falling;

    float grain = hash(floor(uv * uRes * 0.5));
    vec3 fog = night(uv) * 1.5 + haze * 0.66 + car(uv) * 0.24
             + (vec3(0.046, 0.055, 0.072) + uAccent * 0.035) * (0.75 + 0.40 * uv.y);
    fog *= 0.975 + 0.05 * grain;
    fog *= 1.0 + uBeat * 0.05;

    vec3 col = mix(scene * mix(1.0, 1.45, w), fog, uFog * (1.0 - w));
    // Clear glass lets the street's glow in, so writing reads even over the dark.
    col += w * uFog * (fog * 0.60 + uAccent * 0.075 + 0.032);

    // Edges: lit from above, so the lower lip of a stroke shines.
    float lip = max(0.0, slope.y) * 0.55 + length(slope) * 0.12;
    col += (haze * 1.1 + 0.17) * lip * mix(0.35, 1.0, uFog);
    col *= 1.0 - max(0.0, -slope.y) * 0.25;

    vec2 v = uv - 0.5;
    col *= 1.0 - dot(v, v) * 0.55;
    col += (hash(uv * uRes + fract(uTime)) - 0.5) / 170.0;
    gl_FragColor = vec4(col, 1.0);
}
`;

const DROP_VS = `
attribute vec2 aPos;
attribute vec4 aDrop;           // radius in device px, stretch, opacity, seed
uniform vec2 uCanvas;
varying vec2 vCenter;
varying vec3 vDrop;
void main() {
    vCenter = aPos / uCanvas;
    vCenter.y = 1.0 - vCenter.y;
    vDrop = aDrop.yzw;
    gl_Position = vec4(vCenter * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = aDrop.x * 2.0 * (1.0 + aDrop.y * 0.5) + 2.0;
}
`;

const DROP_FS = `${SHARED}
varying vec2 vCenter;
varying vec3 vDrop;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    p.y = -p.y;
    float stretch = vDrop.x;
    // A running drop is narrow at the top and heavy at the bottom.
    p.x *= 1.0 + stretch * (0.55 + 0.5 * p.y);
    p.x += sin(p.y * 3.0 + vDrop.z * 6.28) * 0.06;
    float d = length(p);
    if (d > 1.0) discard;

    // A drop is a tiny fisheye: the city upside down.
    vec2 through = vCenter - p * vec2(0.10, 0.17) * (0.6 + 0.9 * d * d);
    vec3 col = city(clamp(through, 0.0, 1.0)) * 1.35 + tint(texture2D(uHaze, cover(vCenter)).rgb) * 0.35;
    col *= mix(1.0, 0.30, smoothstep(0.55, 1.0, d) * (0.65 + 0.35 * p.y));
    col += vec3(0.55, 0.63, 0.72) * smoothstep(0.34, 0.0, length(p - vec2(-0.32, 0.46))) * 0.65;
    col += (tint(texture2D(uHaze, cover(vCenter)).rgb) + 0.05) * smoothstep(0.45, 0.95, d) * max(0.0, -p.y) * 0.9;
    gl_FragColor = vec4(col, smoothstep(1.0, 0.82, d) * vDrop.y);
}
`;

/** Always the same city: a small seeded generator. */
function seeded(seed) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Paint the city out of focus. Red is accent light, green street light, blue white light. */
function paintLights() {
    const canvas = document.createElement('canvas');
    canvas.width = LIGHTS_W;
    canvas.height = LIGHTS_H;
    const c = canvas.getContext('2d');
    c.fillStyle = 'black';
    c.fillRect(0, 0, LIGHTS_W, LIGHTS_H);
    c.globalCompositeOperation = 'lighter';
    const random = seeded(20);
    const horizon = LIGHTS_H * 0.60;
    const channel = (i, alpha) => `rgba(${i === 0 ? 255 : 0}, ${i === 1 ? 255 : 0}, ${i === 2 ? 255 : 0}, ${alpha})`;
    const pick = () => { const r = random(); return r < 0.46 ? 0 : r < 0.80 ? 1 : 2; };

    // The glow of the city over the horizon.
    for (const [i, alpha] of [[0, 0.30], [1, 0.11]]) {
        const glow = c.createRadialGradient(LIGHTS_W * 0.56, horizon, 0, LIGHTS_W * 0.56, horizon, LIGHTS_W * 0.62);
        glow.addColorStop(0, channel(i, alpha));
        glow.addColorStop(1, channel(i, 0));
        c.fillStyle = glow;
        c.fillRect(0, 0, LIGHTS_W, LIGHTS_H);
    }

    const bokeh = (x, y, r, i, alpha) => {
        const disc = c.createRadialGradient(x, y, 0, x, y, r);
        disc.addColorStop(0, channel(i, alpha * 0.72));
        disc.addColorStop(0.78, channel(i, alpha * 0.86));
        disc.addColorStop(0.90, channel(i, alpha));
        disc.addColorStop(1, channel(i, 0));
        c.fillStyle = disc;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
    };

    // Buildings: windows in columns that get sparser with height.
    for (let b = 0; b < 15; b++) {
        const x = (b + random() * 0.8) / 15 * LIGHTS_W;
        const tall = 0.35 + random() * 0.65;
        const windows = 4 + Math.floor(random() * 8);
        for (let k = 0; k < windows; k++) {
            const y = horizon - random() * tall * horizon * 0.95;
            bokeh(x + (random() - 0.5) * 56, y, 7 + random() * 15, pick(), 0.16 + random() * 0.38);
        }
    }
    // The street: bigger and brighter, with their reflection on the wet road.
    for (let k = 0; k < 34; k++) {
        const near = random();
        const x = random() * LIGHTS_W;
        const y = horizon + (near - 0.35) * 70;
        const r = 13 + near * 30;
        const i = random() < 0.5 ? 1 : pick();
        const alpha = 0.26 + random() * 0.44;
        bokeh(x, y, r, i, alpha);
        const length = 60 + random() * 130;
        const wet = c.createLinearGradient(0, y + r, 0, y + r + length);
        wet.addColorStop(0, channel(i, alpha * 0.34));
        wet.addColorStop(1, channel(i, 0));
        c.fillStyle = wet;
        c.beginPath();
        c.ellipse(x, y + r + length / 2, r * 0.55, length / 2, 0, 0, Math.PI * 2);
        c.fill();
    }
    return canvas;
}

/** The same picture through thick fog: small and blurred by hand (Safari has no canvas filter). */
function blurred(source) {
    const w = 128;
    const h = 72;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.drawImage(source, 0, 0, w, h);
    const image = c.getImageData(0, 0, w, h);
    const { data } = image;
    const line = new Float32Array(Math.max(w, h));
    const radius = 6;
    const pass = (length, count, at) => {
        for (let n = 0; n < count; n++) {
            for (let ch = 0; ch < 3; ch++) {
                for (let i = 0; i < length; i++) line[i] = data[at(n, i) + ch];
                let sum = 0;
                for (let i = -radius; i <= radius; i++) sum += line[Math.min(length - 1, Math.max(0, i))];
                for (let i = 0; i < length; i++) {
                    data[at(n, i) + ch] = sum / (radius * 2 + 1);
                    sum += line[Math.min(length - 1, i + radius + 1)] - line[Math.max(0, i - radius)];
                }
            }
        }
    };
    for (let k = 0; k < 3; k++) {
        pass(w, h, (row, i) => (row * w + i) * 4);
        pass(h, w, (col, i) => (i * w + col) * 4);
    }
    c.putImageData(image, 0, 0);
    return canvas;
}

function program(gl, vertex, fragment) {
    const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
        return shader;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
        const { name } = gl.getActiveUniform(prog, i);
        uniforms[name] = gl.getUniformLocation(prog, name);
    }
    return { prog, uniforms };
}

function texture(gl, source) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return tex;
}

const lengthOf = (stroke) => {
    let sum = 0;
    for (let i = 1; i < stroke.length; i++) sum += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
    return sum;
};

export class Glass {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {{ still?: boolean, onDraw?: (x: number, y: number) => void }} [options]
     *   still: no animation (prefers-reduced-motion): a frame is drawn only when something changes.
     *   onDraw: the pointer is drawing at x, y (0 to 1).
     */
    constructor(canvas, { still = false, onDraw = null } = {}) {
        this.canvas = canvas;
        this.still = still;
        this.onDraw = onDraw;
        /** @type {(() => void) | null} called with each drawn frame, before it is drawn */
        this.onFrame = null;
        this.fog = 1;
        this.fogTarget = 1;
        this.accent = [...DEFAULT_ACCENT];
        this.accentTarget = [...DEFAULT_ACCENT];
        this.shift = [0, 0];
        this.shiftTarget = [0, 0];
        this.beat = 0;
        this.sweep = null;
        this.drops = [];
        this.text = null;
        this.oldTexts = [];
        this.writingArea = null;
        this.time = 0;
        this.quality = 1;
        this.running = false;
        this.ok = this._init();
        if (!this.ok) return;

        this._observer = new ResizeObserver(() => {
            if (canvas.clientWidth !== this.width || canvas.clientHeight !== this.height) this.resize();
        });
        this._observer.observe(canvas);
        this._onVisibility = () => { if (!document.hidden) this._last = 0; };
        document.addEventListener('visibilitychange', this._onVisibility);
        this._bindPointer();
        this.resize();
        this._seedDrops();
        this.start();
    }

    _init() {
        try {
            const gl = this.canvas.getContext('webgl', {
                alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power',
            });
            if (!gl) return false;
            this.gl = gl;
            this.pane = program(gl, QUAD_VS, QUAD_FS);
            this.drop = program(gl, DROP_VS, DROP_FS);
        } catch (e) {
            console.warn('[setup] no fogged window on this browser:', e);
            return false;
        }
        const { gl } = this;
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        const lights = paintLights();
        this.lightsTex = texture(gl, lights);
        this.hazeTex = texture(gl, blurred(lights));
        this.maskTex = texture(gl, null);
        this.quadBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        this.dropData = new Float32Array(MAX_DROPS * DROP_FLOATS);
        this.dropBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dropBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.dropData.byteLength, gl.DYNAMIC_DRAW);

        // `marks` keeps what wiped the glass and fogs up again; `mask` is marks + writing.
        this.marks = document.createElement('canvas').getContext('2d');
        this.mask = document.createElement('canvas').getContext('2d');
        this._onLost = (e) => { e.preventDefault(); this.ok = false; this.stop(); };
        this.canvas.addEventListener('webglcontextlost', this._onLost);
        return true;
    }

    // ------------------------------------------------------------- controls

    /** How fogged the pane is, 0 to 1 (eased). */
    setFog(value) {
        this.fogTarget = value;
        this._poke();
    }

    /** The colour of the accent lights, as any CSS colour (eased). */
    setAccent(color) {
        const hex = cssColorToHex(color);
        if (!hex) return;
        this.accentTarget = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
        this._poke();
    }

    /** Where writing goes: an element whose box is kept free for it. */
    setWritingArea(element) {
        this.writingArea = element;
        this._layoutText(true);
    }

    /**
     * Write on the glass. What stays the same from the last text is not
     * written again, so this can follow someone typing.
     * @param {string} content
     * @param {{ size?: number, under?: string }} [options] size: the tallest a capital
     *   may be, in px. under: a line in a small hand below it
     */
    write(content, { size = 170, under = '' } = {}) {
        if (!this.ok) return;
        if (this.text && this.text.content === content && this.text.size === size && this.text.under === under) return;
        const before = this.text;
        if (before) this.oldTexts.push({ ...before, alpha: 1 });
        this.text = { content, size, under, strokes: [], main: 0, lengths: [], total: 0, drawn: 0, font: null };
        this._layoutText(false);
        if (this.still) this.text.drawn = this.text.total;
        else if (before && content.startsWith(before.content) && before.content) {
            const kept = write(before.content).strokes.length;
            this.text.drawn = Math.min(before.drawn >= before.total ? Infinity : before.drawn,
                this.text.lengths.slice(0, kept).reduce((a, b) => a + b, 0));
        } else if (before && before.content.startsWith(content)) {
            this.text.drawn = this.text.total;
        }
        // Following someone typing, the glass would end up all drips.
        this.text.fresh = !before || !(content.startsWith(before.content) && before.content);
        if (before && this.text.fresh) this.breathe();
        this._poke();
    }

    /** Breathe on the glass: what was drawn on it fogs up, to write something new. */
    breathe() {
        if (!this.ok) return;
        this._breath = 1;
        if (this.still) this.marks.clearRect(0, 0, this.marks.canvas.width, this.marks.canvas.height);
    }

    /** A drop lands on the glass. x and y from 0 to 1. */
    plop(x, y, radius = 7) {
        if (!this.ok || this.still) return;
        this._addDrop(x * this.width, y * this.height, radius, { alpha: 0 });
    }

    /** The lights breathe with the music. */
    pulse(amount = 1) {
        if (!this.still) this.beat = Math.max(this.beat, amount);
    }

    /** A car goes by. */
    passCar(seconds = 3.2) {
        if (!this.still) this.sweep = { t: 0, seconds, dir: Math.random() < 0.5 ? 1 : -1 };
    }

    start() {
        if (this.running || !this.ok) return;
        this.running = true;
        this._last = 0;
        const frame = (now) => {
            if (!this.running) return;
            this._raf = requestAnimationFrame(frame);
            this._tick(now);
        };
        if (this.still) this._poke();
        else this._raf = requestAnimationFrame(frame);
    }

    stop() {
        this.running = false;
        cancelAnimationFrame(this._raf);
    }

    destroy() {
        this.stop();
        this._observer?.disconnect();
        document.removeEventListener('visibilitychange', this._onVisibility);
        this.canvas.removeEventListener('webglcontextlost', this._onLost);
        this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    }

    /** With no animation, redraw once with everything where it is going. */
    _poke() {
        if (!this.still || !this.ok || this._poked) return;
        this._poked = true;
        requestAnimationFrame(() => {
            this._poked = false;
            this.fog = this.fogTarget;
            this.accent = [...this.accentTarget];
            this.oldTexts = [];
            this._composeMask();
            this._draw();
        });
    }

    // ------------------------------------------------------------- layout

    resize() {
        const { canvas } = this;
        this.width = Math.max(1, canvas.clientWidth);
        this.height = Math.max(1, canvas.clientHeight);
        this._resizePane();
        this.maskScale = Math.min(0.75, MASK_MAX_W / Math.max(this.width, this.height));
        for (const c of [this.marks, this.mask]) {
            c.canvas.width = Math.max(1, Math.round(this.width * this.maskScale));
            c.canvas.height = Math.max(1, Math.round(this.height * this.maskScale));
            c.lineCap = 'round';
            c.lineJoin = 'round';
            c.strokeStyle = 'white';
            c.fillStyle = 'white';
        }
        this._maskSize = null;
        this._layoutText(true);
        this._poke();
    }

    /** Place the text in its area. `settled`: the same text in a new place, already written. */
    _layoutText(settled) {
        const { text } = this;
        if (!text || !this.writingArea) return;
        const pane = this.canvas.getBoundingClientRect();
        const area = this.writingArea.getBoundingClientRect();
        const box = { x: area.left - pane.left, y: area.top - pane.top, width: area.width, height: area.height };
        const laid = fit(text.content, text.under ? { ...box, height: box.height * 0.68 } : box, { maxSize: text.size });
        const done = text.total > 0 && text.drawn >= text.total;
        text.font = laid.missing.length ? box : null;
        text.strokes = text.font ? [] : laid.strokes;
        text.main = text.strokes.length;
        if (text.under && text.main) this._layoutUnder(text, laid.size, box);
        text.lengths = text.strokes.map((s) => Math.max(1, lengthOf(s)));
        // What the alphabet cannot write appears at once, in the page's font.
        text.total = text.font ? 1 : text.lengths.reduce((a, b) => a + b, 0);
        text.thickness = Math.max(5, laid.size * 0.088);
        if (settled && done) text.drawn = text.total;
    }

    /** The small line: right below the big one, and the two in the middle of the box. */
    _layoutUnder(text, size, box) {
        const edges = (strokes) => {
            const ys = strokes.flat().map(([, y]) => y);
            return [Math.min(...ys), Math.max(...ys)];
        };
        const small = fit(text.under, { ...box, height: box.height * 0.3 }, { maxSize: size * 0.28 });
        if (small.missing.length) return;
        const [top, bottom] = edges(text.strokes);
        const [smallTop, smallBottom] = edges(small.strokes);
        const below = bottom + size * 0.14 - smallTop;
        const up = box.y + (box.height - (smallBottom + below - top)) / 2 - top;
        const move = (strokes, dy) => strokes.map((stroke) => stroke.map(([x, y]) => [x, y + dy]));
        text.strokes = [...move(text.strokes, up), ...move(small.strokes, below + up)];
        text.underThickness = Math.max(3.2, small.size * 0.1);
        const xs = small.strokes.flat().map(([x]) => x);
        text.keepClear = [Math.min(...xs) - 10, Math.max(...xs) + 10];
    }

    // ------------------------------------------------------------- drops

    _seedDrops() {
        const wanted = Math.min(380, Math.round(this.width * this.height / 5200));
        for (let i = 0; i < wanted; i++) {
            this._addDrop(Math.random() * this.width, Math.random() * this.height, this._smallRadius(), { alpha: 1 });
        }
    }

    _smallRadius() {
        return 1.2 + Math.pow(Math.random(), 2.6) * 3.9;
    }

    _addDrop(x, y, r, { alpha = 0, vy = 0 } = {}) {
        if (this.drops.length >= MAX_DROPS) return null;
        const drop = {
            x, y, r, alpha, vy, seed: Math.random(), stretch: 0,
            life: 14 + Math.random() * 40, slip: 0, trail: 0, heavy: r > 5.2,
        };
        this.drops.push(drop);
        return drop;
    }

    _simulate(dt) {
        const { drops } = this;
        const area = this.width * this.height / 1e6;
        if (Math.random() < dt * 26 * area) {
            this._addDrop(Math.random() * this.width, Math.random() * this.height, this._smallRadius());
        }
        if (Math.random() < dt * 1.1 * area) {
            const x = Math.random() * this.width;
            // Small writing would not survive a drop running through it.
            const [from, to] = this.text?.keepClear ?? [0, 0];
            if (x < from || x > to) this._addDrop(x, Math.random() * this.height * 0.7, 5 + Math.random() * 4.5);
        }

        const runners = drops.filter((d) => d.heavy);
        for (const d of drops) {
            d.alpha = Math.min(1, d.alpha + dt * 7);
            d.life -= dt;
            if (!d.heavy) {
                if (d.life < 0) d.r -= dt * 1.2;
                continue;
            }
            // Water sticks, gives way, and sticks again.
            d.slip -= dt;
            if (d.slip <= 0) {
                d.slip = 0.25 + Math.random() * 1.3;
                d.target = Math.random() < 0.34 ? 6 + Math.random() * 16 : (d.r - 3) * (20 + Math.random() * 34);
                d.drift = (Math.random() - 0.5) * 16;
            }
            d.vy += (d.target - d.vy) * Math.min(1, dt * 3.2);
            const fromX = d.x;
            const fromY = d.y;
            d.y += d.vy * dt;
            d.x += d.drift * dt * Math.min(1, d.vy / 60);
            d.stretch += (Math.min(0.8, d.vy / 190) - d.stretch) * Math.min(1, dt * 5);
            this._wipe(fromX, fromY, d.x, d.y, d.r * 1.3, 0.5, 'butt');
            d.trail += d.y - fromY;
            if (d.trail > 9 + d.r * 2.2) {
                d.trail = 0;
                this._addDrop(d.x + (Math.random() - 0.5) * d.r * 0.5, d.y - d.r * 2.2, d.r * (0.16 + Math.random() * 0.24), { alpha: 0.6 });
                d.r -= 0.05;
            }
            if (d.r < 3.4) d.heavy = false;
        }
        for (const d of runners) {
            for (const other of drops) {
                if (other === d || other.r <= 0 || other.r > d.r) continue;
                const dx = other.x - d.x;
                const dy = other.y - d.y;
                if (dy < -d.r * 0.8) continue;
                const reach = d.r + other.r * 0.6;
                if (dx * dx + dy * dy < reach * reach) {
                    d.r = Math.min(13, Math.cbrt(d.r ** 3 + other.r ** 3));
                    other.r = 0;
                }
            }
        }
        this.drops = drops.filter((d) => d.r > 0.5 && d.y < this.height + 30);
    }

    /** cap: 'butt' for a line drawn frame by frame, whose pieces must not add up where they meet. */
    _wipe(x0, y0, x1, y1, width, alpha = 1, cap = 'round') {
        const c = this.marks;
        const k = this.maskScale;
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = alpha;
        c.lineWidth = Math.max(1, width * k);
        c.lineCap = cap;
        c.beginPath();
        c.moveTo(x0 * k, y0 * k);
        c.lineTo(x1 * k + 0.01, y1 * k);
        c.stroke();
        c.globalAlpha = 1;
    }

    // ------------------------------------------------------------- the finger

    _bindPointer() {
        const { canvas } = this;
        let last = null;
        const at = (e) => {
            const rect = canvas.getBoundingClientRect();
            return [e.clientX - rect.left, e.clientY - rect.top];
        };
        canvas.addEventListener('pointerdown', (e) => {
            if (e.button > 0) return;
            last = at(e);
            try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
            this._wipe(...last, ...last, 24);
            this.onDraw?.(last[0] / this.width, last[1] / this.height);
            this._poke();
        });
        canvas.addEventListener('pointermove', (e) => {
            const [x, y] = at(e);
            this.shiftTarget = [(x / this.width - 0.5) * 0.010, (0.5 - y / this.height) * 0.006];
            if (!last) return;
            this._wipe(...last, x, y, 24);
            last = [x, y];
            this.onDraw?.(x / this.width, y / this.height);
            this._poke();
        });
        const lift = () => {
            // Water gathers where the finger leaves the glass, and runs.
            if (last && !this.still) this._addDrop(last[0], last[1] + 9, 5.6 + Math.random() * 1.6);
            last = null;
        };
        canvas.addEventListener('pointerup', lift);
        canvas.addEventListener('pointercancel', lift);
    }

    // ------------------------------------------------------------- frame

    _tick(now) {
        const seconds = now / 1000;
        const raw = this._last ? seconds - this._last : 1 / 60;
        this._last = seconds;
        const dt = Math.min(0.05, raw);
        this.time += dt;
        this.onFrame?.();

        this._adapt(raw);

        const ease = (rate) => 1 - Math.exp(-dt * rate);
        this.fog += (this.fogTarget - this.fog) * ease(1.1);
        for (let i = 0; i < 3; i++) this.accent[i] += (this.accentTarget[i] - this.accent[i]) * ease(3);
        for (let i = 0; i < 2; i++) this.shift[i] += (this.shiftTarget[i] - this.shift[i]) * ease(2);
        this.beat *= Math.exp(-dt * 4.5);
        if (this.sweep) {
            this.sweep.t += dt / this.sweep.seconds;
            if (this.sweep.t >= 1) this.sweep = null;
        }

        this._simulate(dt);

        // Breath on the glass: what was wiped slowly fogs up again. 8-bit
        // alpha never quite reaches 0 this way; the shader ignores the rest.
        this._refog = (this._refog || 0) + dt;
        if (this._breath > 0) this._breath -= Math.min(0.12, raw);
        if (this._refog > 0.2 || this._breath > 0) {
            this._refog = 0;
            const c = this.marks;
            c.globalCompositeOperation = 'destination-out';
            c.globalAlpha = this._breath > 0 ? Math.min(1, raw * 4.5) : 0.022;
            c.fillRect(0, 0, c.canvas.width, c.canvas.height);
            c.globalAlpha = 1;
        }

        if (this.text && this.text.drawn < this.text.total) {
            const speed = Math.max(WRITE_SPEED, this.text.total / 2.2);
            this.text.drawn = Math.min(this.text.total, this.text.drawn + speed * Math.min(0.12, raw));
            if (this.text.drawn >= this.text.total && this.text.fresh && !this.text.under) this._drip();
        }
        for (const old of this.oldTexts) old.alpha -= Math.min(0.12, raw) * 2.6;
        this.oldTexts = this.oldTexts.filter((o) => o.alpha > 0);

        this._composeMask();
        this._draw();
    }

    /**
     * A machine that cannot keep up gets fewer pixels, not fewer frames. If
     * that does not help, the page is being held back by something else (a
     * 30 Hz screen, a throttled tab): full quality again, and leave it.
     */
    _adapt(raw) {
        if (this.adapted || raw > 0.5) return;
        const watch = this._watch ||= { frames: 0, seconds: 0 };
        watch.frames += 1;
        watch.seconds += raw;
        if (watch.seconds < 1.5) return;
        const fps = watch.frames / watch.seconds;
        this._watch = null;
        if (this._fpsBefore) {
            if (fps < this._fpsBefore * 1.2) {
                this.quality = 1;
                this.adapted = true;
                this._resizePane();
                return;
            }
            this._fpsBefore = 0;
        }
        if (fps > 42) return;
        if (this.quality < 0.5) {
            this.adapted = true;
            return;
        }
        this._fpsBefore = fps;
        this.quality *= 0.7;
        this._resizePane();
    }

    _resizePane() {
        this.ratio = Math.min(window.devicePixelRatio || 1, 1.5) * this.quality;
        this.canvas.width = Math.round(this.width * this.ratio);
        this.canvas.height = Math.round(this.height * this.ratio);
    }

    /** Fresh writing lets go of a couple of drops. */
    _drip() {
        const { strokes } = this.text;
        for (let i = 0; i < Math.min(2, strokes.length); i++) {
            const stroke = strokes[Math.floor(Math.random() * strokes.length)];
            const low = stroke.reduce((a, b) => (b[1] > a[1] ? b : a));
            const drop = this._addDrop(low[0], low[1] + 3, 4.6 + Math.random() * 1.4);
            if (drop) drop.heavy = true;
        }
    }

    _composeMask() {
        const c = this.mask;
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = 1;
        c.clearRect(0, 0, c.canvas.width, c.canvas.height);
        c.drawImage(this.marks.canvas, 0, 0);
        for (const old of this.oldTexts) this._drawText(c, old, old.alpha);
        if (this.text) this._drawText(c, this.text, 1);
        const { gl } = this;
        gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
        const size = `${c.canvas.width}x${c.canvas.height}`;
        if (this._maskSize === size) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas);
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas);
        this._maskSize = size;
    }

    _drawText(c, text, alpha) {
        const k = this.maskScale;
        if (text.font) {
            c.globalAlpha = alpha;
            const px = Math.min(text.size, text.font.height * 0.7) * k;
            c.font = `600 ${px}px ${getComputedStyle(document.body).fontFamily}`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(text.content, (text.font.x + text.font.width / 2) * k,
                (text.font.y + text.font.height / 2) * k, text.font.width * k);
            c.globalAlpha = 1;
            return;
        }
        // A soft wide pass under a firm narrow one: the shader turns it into an edge.
        for (const [width, strength] of [[1.35, 0.35], [0.85, 1]]) {
            c.globalAlpha = alpha * strength;
            let left = text.drawn;
            for (const [from, to, thickness] of [
                [0, text.main, text.thickness], [text.main, text.strokes.length, text.underThickness],
            ]) {
                if (from === to) continue;
                c.lineWidth = thickness * width * k;
                c.beginPath();
                for (let i = from; i < to && left > 0; i++) {
                    this._traceStroke(c, text.strokes[i], left, k);
                    left -= text.lengths[i];
                }
                c.stroke();
            }
        }
        c.globalAlpha = 1;
    }

    /** The first `length` px of a stroke. */
    _traceStroke(c, stroke, length, k) {
        c.moveTo(stroke[0][0] * k, stroke[0][1] * k);
        let left = length;
        for (let i = 1; i < stroke.length && left > 0; i++) {
            const [x0, y0] = stroke[i - 1];
            const [x1, y1] = stroke[i];
            const d = Math.hypot(x1 - x0, y1 - y0) || 0.001;
            const t = Math.min(1, left / d);
            c.lineTo((x0 + (x1 - x0) * t) * k + 0.01, (y0 + (y1 - y0) * t) * k);
            left -= d;
        }
    }

    _common(uniforms) {
        const { gl } = this;
        gl.uniform1i(uniforms.uLights, 0);
        gl.uniform1i(uniforms.uHaze, 1);
        gl.uniform2f(uniforms.uRes, this.width, this.height);
        gl.uniform2f(uniforms.uShift, ...this.shift);
        gl.uniform1f(uniforms.uTime, this.time);
        gl.uniform1f(uniforms.uBeat, this.beat);
        const s = this.sweep;
        gl.uniform1f(uniforms.uSweep, s ? (s.dir > 0 ? s.t : 1 - s.t) * 1.9 - 0.45 : 0);
        gl.uniform1f(uniforms.uSweepAmount, s ? Math.sin(s.t * Math.PI) * 0.75 : 0);
        gl.uniform3f(uniforms.uAccent, ...this.accent);
    }

    _draw() {
        const { gl, pane, drop } = this;
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.hazeTex);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.lightsTex);

        gl.disable(gl.BLEND);
        gl.useProgram(pane.prog);
        this._common(pane.uniforms);
        gl.uniform1i(pane.uniforms.uMask, 2);
        gl.uniform2f(pane.uniforms.uMaskTexel, 1 / this.mask.canvas.width, 1 / this.mask.canvas.height);
        gl.uniform1f(pane.uniforms.uFog, this.fog);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
        const aQuad = gl.getAttribLocation(pane.prog, 'aPos');
        gl.enableVertexAttribArray(aQuad);
        gl.vertexAttribPointer(aQuad, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        const count = Math.min(MAX_DROPS, this.drops.length);
        for (let i = 0; i < count; i++) {
            const d = this.drops[i];
            this.dropData.set([d.x, d.y, d.r * this.ratio, d.stretch, d.alpha * 0.94, d.seed], i * DROP_FLOATS);
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(drop.prog);
        this._common(drop.uniforms);
        gl.uniform2f(drop.uniforms.uCanvas, this.width, this.height);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dropBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dropData.subarray(0, count * DROP_FLOATS));
        const aPos = gl.getAttribLocation(drop.prog, 'aPos');
        const aDrop = gl.getAttribLocation(drop.prog, 'aDrop');
        gl.enableVertexAttribArray(aPos);
        gl.enableVertexAttribArray(aDrop);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, DROP_FLOATS * 4, 0);
        gl.vertexAttribPointer(aDrop, 4, gl.FLOAT, false, DROP_FLOATS * 4, 8);
        gl.drawArrays(gl.POINTS, 0, count);
    }
}
