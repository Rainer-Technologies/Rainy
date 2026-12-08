// The light show's shared core (static/js/lightshow): the conductor, the
// lyrics timeline and the environment registry. No DOM, no audio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlaybackClock } from '../../static/js/lightshow/clock.js';
import { Conductor, MIN_FLASH_GAP } from '../../static/js/lightshow/conductor.js';
import { Score } from '../../static/js/lightshow/score.js';
import { ScoreSource, LiveSource } from '../../static/js/lightshow/sources.js';
import { extractCoverPaletteFromPixels } from '../../static/js/lightshow/coverPalette.js';
import { Renderer } from '../../static/js/lightshow/environments/classic/fixtures.js';
import { HardwareBridgeClient } from '../../static/js/lightshow/hardwareBridge.js';
import { LyricsTimeline, buildLines, pickTransition, tokenize, LEAD, REST_AFTER } from '../../static/js/lightshow/lyricsTimeline.js';
import {
    ENVIRONMENTS, DEFAULT_ENVIRONMENT, environmentIds, environmentText, environmentsLoaded, normalizeEnvironment,
    onEnvironmentsChange, resolveEnvironment, nextEnvironment, setInstalled, unsupportedReason,
} from '../../static/js/lightshow/environments/index.js';
import * as sdk from '../../static/js/lightshow/sdk.js';

/** A musical frame like the sources produce, with overrides. */
function frame(over = {}) {
    return {
        t: 0,
        bands: { sub: 0, bass: 0, mid: 0, high: 0, air: 0, rms: 0.5, harm: 0 },
        hits: { k: 0, s: 0, h: 0 },
        beat: 0, bar: 0, period: 0.5, newBeat: false, newBar: false,
        section: { label: 'verse', idx: 0, key: 'C', mode: 'major' },
        sectionBar: 0, nextIn: Infinity,
        dropIn: Infinity, stopDepth: 0, stopIn: Infinity, buildProgress: 0,
        events: [], profile: { genre: 'pop', intensity: 0.6 },
        jumped: false, running: true,
        ...over,
    };
}
const PREFS = { intensity: 'auto', reduceFlashing: false };

// ------------------------------------------------------------- conductor

test('conductor: at most three full flashes per second', () => {
    const c = new Conductor();
    let full = 0;
    for (let i = 0; i < 100; i++) {
        const now = 10 + i * 0.01;       // a hit asking for a flash every 10 ms
        c.update(frame(), PREFS, now, now, 0.01);
        c.flashAmt = 0;
        c.flash(1, [255, 255, 255]);
        if (c.flashAmt > 0.12) full++;
    }
    assert.ok(full <= Math.ceil(1 / MIN_FLASH_GAP), `${full} flashes in one second`);
    assert.ok(full >= 2, 'the limiter still lets flashes through');
});

test('conductor: reduce flashing turns strobes into soft colour pulses', () => {
    const c = new Conductor();
    c.update(frame(), { ...PREFS, reduceFlashing: true }, 5, 5, 0.016);
    c.flash(1, [255, 255, 255]);
    assert.ok(c.flashAmt <= 0.2);
    assert.notDeepEqual(c.flashColor, [255, 255, 255], 'tinted with the palette');
});

test('conductor: blackouts cut the dimmer at once, pause eases it down', () => {
    const c = new Conductor();
    c.update(frame({ stopDepth: 1 }), PREFS, 1, 1, 0.016);
    assert.ok(Math.abs(c.dim - 0.04) < 1e-9);
    c.update(frame({ jumped: true }), PREFS, 2, 2, 0.016);
    assert.equal(c.dim, 1);
    for (let i = 0; i < 120; i++) c.update(frame({ running: false }), PREFS, 2, 2 + i / 60, 1 / 60);
    assert.ok(Math.abs(c.dim - 0.35) < 0.01);
});

test('conductor: counts 8-bar phrases, but never starts one in a section\'s last two bars', () => {
    const c = new Conductor();
    c.update(frame({ sectionBar: 7 }), PREFS, 0, 0, 0.016);
    assert.equal(c.phrase, 0);
    c.update(frame({ sectionBar: 8 }), PREFS, 0, 0, 0.016);
    assert.equal(c.phrase, 1);
    c.update(frame({ sectionBar: 16, nextIn: 2 }), PREFS, 0, 0, 0.016);   // 2 s left, bars are 2 s long
    assert.equal(c.phrase, 1, 'held: the section ends in under two bars');
    c.update(frame({ sectionBar: 0, section: { label: 'chorus', idx: 1 } }), PREFS, 0, 0, 0.016);
    assert.equal(c.phrase, 0);
});

test('conductor: a drop snaps the palette, other sections glide to it', () => {
    const c = new Conductor();
    c.update(frame({ jumped: true }), PREFS, 0, 0, 0.016);
    const verse = c.palette.a.slice();
    c.update(frame({ section: { label: 'chorus', idx: 1, key: 'F#', mode: 'minor' } }), PREFS, 0, 0, 0.016);
    assert.notDeepEqual(c.palette.a, c.paletteTarget.a, 'still gliding');
    assert.notDeepEqual(c.palette.a, verse, 'but moving');
    c.update(frame({ section: { label: 'drop', idx: 2, key: 'A', mode: 'minor' } }), PREFS, 0, 0, 0.016);
    assert.deepEqual(c.palette.a, c.paletteTarget.a);
});

test('conductor: hit pulses attack at once and ring out; intensity follows the setting', () => {
    const c = new Conductor();
    c.update(frame({ hits: { k: 0.9, s: 0, h: 0 } }), PREFS, 0, 0, 0.016);
    assert.equal(c.pulse.k, 0.9);
    c.update(frame(), PREFS, 0, 0.1, 0.1);
    assert.ok(c.pulse.k < 0.9 && c.pulse.k > 0.3);
    assert.ok(Math.abs(c.I - (0.35 + 0.65 * 0.6)) < 1e-9);
    c.update(frame(), { ...PREFS, intensity: 'chill' }, 0, 0.2, 0.1);
    assert.equal(c.I, 0.3);
    c.flash(0.6, [255, 255, 255]);
    c.blind(0.5);
    c.burst(1);
    c.settle(0.1);
    assert.ok(c.flashAmt < 0.6 && c.blinderAmt < 0.5 && c.burstAmt < 1);
});

// ---------------------------------------------------------------- lyrics

const SYNCED = [
    { time: 10, text: 'Hello darkness (my old friend)' },
    { time: 14, text: '' },
    { time: 30, text: 'I have come again' },
];

test('lyrics: words in parentheses become ad-libs, the rest stays the line', () => {
    assert.deepEqual(tokenize('go (oh (yeah)) now').map((w) => [w.text, w.back]),
        [['go', false], ['oh', true], ['yeah', true], ['now', false]]);
    const { lines, adlibs } = buildLines(SYNCED, null);
    assert.deepEqual(lines[0].words.map((w) => w.text), ['Hello', 'darkness']);
    assert.equal(adlibs.length, 1);
    assert.deepEqual(adlibs[0].words.map((w) => w.text), ['my', 'old', 'friend']);
    assert.ok(lines[1].blank, 'an empty line is an instrumental ♪');
    // A song sung entirely in parentheses keeps its lines.
    const all = buildLines([{ time: 1, text: '(la la la)' }], null);
    assert.equal(all.lines.length, 1);
    assert.equal(all.adlibs.length, 0);
});

test('lyrics: aligned word times are used as they are, estimates stay inside the line', () => {
    const aligned = [[[10.2, 10.6], [10.7, 11.9], [12, 12.2], [12.3, 12.5], [12.6, 13]], null, null];
    const exact = buildLines(SYNCED, aligned).lines[0];
    assert.deepEqual(exact.words.map((w) => [w.s, w.e]), [[10.2, 10.6], [10.7, 11.9]]);
    const guess = buildLines(SYNCED, null).lines[2];
    assert.equal(guess.words[0].s, 30);
    for (let k = 1; k < guess.words.length; k++) assert.ok(guess.words[k].s >= guess.words[k - 1].e);
    assert.ok(guess.end < 36);
});

test('lyrics: a line goes live a little early, but not over the previous line\'s last word', () => {
    const { lines } = buildLines([{ time: 5, text: 'one two' }, { time: 6, text: 'three' }], [[[5, 5.3], [5.4, 6.4]], [[6.5, 7]]]);
    assert.ok(Math.abs(lines[0].on - (5 - LEAD)) < 1e-9);
    assert.equal(lines[1].on, 6.4, 'waits for "two" to finish');
});

test('lyrics: timeline lookups (line on stage, resting, instrumental breaks)', () => {
    const tl = new LyricsTimeline();
    const built = buildLines(SYNCED, null);
    tl.lines = built.lines;
    tl.adlibs = built.adlibs;
    assert.ok(tl.ready);
    assert.equal(tl.lineIndex(0), -1);
    assert.equal(tl.lineIndex(10), 0);
    assert.equal(tl.lineIndex(31), 2);
    assert.ok(tl.resting(3, -1));
    assert.ok(!tl.resting(10.5, 0));
    assert.ok(tl.resting(tl.lines[0].end + REST_AFTER + 0.1, 0));
    assert.deepEqual(tl.breakAt(3, -1), { a: 0, b: 10 }, 'the run-in before the first line');
    assert.equal(tl.breakAt(10.5, 0), null);
    assert.deepEqual(tl.breakAt(20, 1), { a: 14, b: 30 }, 'the ♪ line');
    assert.equal(tl.breakAt(40, 2).b, Infinity, 'the outro');
});

test('lyrics: transitions are deterministic and never repeat back to back', () => {
    const chorus = frame({ section: { label: 'chorus', idx: 1 } });
    assert.equal(pickTransition(chorus, 4, ''), pickTransition(chorus, 4, ''));
    let last = '';
    for (let i = 0; i < 12; i++) {
        const pick = pickTransition(chorus, i, last);
        assert.notEqual(pick, last);
        last = pick;
    }
    assert.equal(pickTransition(frame({ section: { label: 'build', idx: 2 } }), 3, 'sweep'), 'sweep', 'a one-way pool may repeat');
});

// ---------------------------------------------------------- environments

/** An installed environment as `GET /api/environments` lists it. */
function installed(id, over = {}) {
    const base = `/environments/${id}/${over.rev || 'abc123'}/`;
    return {
        id, name: id[0].toUpperCase() + id.slice(1), version: '1.0.0', api: sdk.API_VERSION, description: `The ${id} show`,
        author: 'Someone', layout: 'stage', requires: [], i18n: {}, base, entry: `${base}index.js`, styles: [], preview: null,
        enabled: true, dev: false, ...over,
    };
}

test('environments: unknown or unusable ids fall back to the default', () => {
    setInstalled([]);
    assert.equal(DEFAULT_ENVIRONMENT, 'classic');
    assert.equal(unsupportedReason('classic'), '');
    assert.deepEqual(environmentIds(), ['classic']);
    assert.equal(normalizeEnvironment('nope'), 'classic');
    assert.equal(normalizeEnvironment(undefined), 'classic');
    assert.equal(normalizeEnvironment('constructor'), 'classic');
    assert.equal(resolveEnvironment('classic'), 'classic');
    assert.equal(resolveEnvironment('classic', new Set(['classic'])), 'classic');
    assert.equal(nextEnvironment('classic'), 'classic');
});

test('environments: the registry follows what the server has installed', () => {
    const seen = [];
    const stop = onEnvironmentsChange((ids) => seen.push(ids));
    assert.deepEqual(setInstalled([installed('zeta'), installed('alpha', { layout: 'immersive' })]).sort(), ['alpha', 'zeta']);
    assert.ok(environmentsLoaded());
    // The built-in one first, then by name.
    assert.deepEqual(environmentIds(), ['classic', 'alpha', 'zeta']);
    assert.equal(ENVIRONMENTS.alpha.layout, 'immersive');
    assert.equal(ENVIRONMENTS.alpha.baseUrl, '/environments/alpha/abc123/');
    assert.equal(normalizeEnvironment('alpha'), 'alpha');
    assert.equal(resolveEnvironment('alpha'), 'alpha');
    assert.equal(resolveEnvironment('alpha', new Set(['alpha'])), 'classic', 'it failed on this device');
    assert.equal(nextEnvironment('classic'), 'alpha');
    assert.equal(nextEnvironment('zeta'), 'classic');

    // The same files again: nothing changed, and the entry is the very same object.
    const alpha = ENVIRONMENTS.alpha;
    assert.deepEqual(setInstalled([installed('zeta'), installed('alpha', { layout: 'immersive' })]), []);
    assert.equal(ENVIRONMENTS.alpha, alpha);
    // A new version is served from a new address: a new entry.
    assert.deepEqual(setInstalled([installed('zeta'), installed('alpha', { rev: 'def456' })]), ['alpha']);
    assert.notEqual(ENVIRONMENTS.alpha, alpha);
    // Removed or switched off on the server: gone, and a preference for it falls back.
    assert.deepEqual(setInstalled([installed('alpha', { rev: 'def456' }), installed('zeta', { enabled: false })]), ['zeta']);
    assert.equal(normalizeEnvironment('zeta'), 'classic');
    stop();
    setInstalled([]);
    assert.deepEqual(seen.map((ids) => ids.join()), ['alpha,zeta', 'alpha', 'zeta']);
    assert.deepEqual(environmentIds(), ['classic']);
});

test('environments: a package cannot take the place of a built-in one, or run on a device that lacks what it needs', () => {
    setInstalled([
        installed('classic', { name: 'Impostor' }),
        installed('future', { api: sdk.API_VERSION + 1 }),
        installed('gl', { requires: ['webgl2'] }),
        installed('local', { i18n: { es: { name: 'Local', description: 'El espectáculo local' } } }),
    ]);
    assert.equal(ENVIRONMENTS.classic.name, 'Classic');
    assert.ok(ENVIRONMENTS.classic.builtin);
    assert.equal(unsupportedReason('future'), 'api');
    assert.equal(resolveEnvironment('future'), 'classic');
    // (No document here, so no WebGL.)
    assert.equal(unsupportedReason('gl'), 'webgl2');
    assert.equal(resolveEnvironment('gl'), 'classic');
    assert.equal(unsupportedReason('nope'), 'missing');
    assert.equal(environmentText('local', 'description', 'es'), 'El espectáculo local');
    assert.equal(environmentText('local', 'description', 'es-MX'), 'El espectáculo local');
    assert.equal(environmentText('local', 'description', 'pl'), 'The local show');
    setInstalled([]);
});

test('sdk: the names a package may import are a contract', () => {
    // Adding to this list is fine. Removing or renaming anything breaks installed packages:
    // that takes a new API_VERSION.
    assert.equal(sdk.API_VERSION, 1);
    assert.deepEqual(Object.keys(sdk).sort(), [
        'API_VERSION', 'HELD', 'HOLD_MAX', 'LEAD', 'MIN_FLASH_GAP', 'PHRASE_BARS', 'REST_AFTER', 'TAU',
        'altBeat', 'clamp', 'floorIndex', 'hash', 'hsl', 'lerp', 'mixHue', 'mixOklab', 'mixRgb',
        'oklabToRgb', 'oklch', 'paletteFor', 'pickTransition', 'rgbToOklab', 'rgba', 'smooth', 'songDna',
        'stepEase', 'toWhite', 'wheelToOklchHue',
    ].sort());
});

test('styling hooks: the parts of the player a package may restyle are still there', () => {
    // docs/ENVIRONMENTS.md promises these to environment stylesheets. Renaming one breaks installed
    // packages: keep the old name working, or wait for a new API_VERSION.
    const root = fileURLToPath(new URL('../../static/', import.meta.url));
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    const player = html.slice(html.indexOf('<div id="fullscreen-player"'));
    for (const id of ['fullscreen-player', 'fs-volume-btn', 'fs-lightshow-btn', 'fs-close-btn']) {
        assert.ok(html.includes(`id="${id}"`), `#${id}`);
    }
    for (const name of [
        'fs-backdrop', 'fs-brand', 'fs-content', 'fs-queue-container', 'fs-current-info', 'fs-artwork-container',
        'fs-title', 'fs-artist', 'fs-player-controls', 'fs-progress-container', 'fs-progress-bar', 'fs-progress-fill',
        'fs-time', 'fs-buttons', 'fs-control-btn', 'play-pause',
    ]) {
        assert.match(player, new RegExp(`class="[^"]*\\b${name}\\b`), `.${name}`);
    }
    // The show's own parts and the palette variables are made by the engine and the host.
    const engine = readFileSync(join(root, 'js/lightshow/engine.js'), 'utf8');
    const host = readFileSync(join(root, 'js/lightshow/environments/host.js'), 'utf8');
    for (const name of ['ls-hud', 'ls-hud-btn', 'lightshow-on', 'ls-lowpower']) assert.ok(engine.includes(name), name);
    for (const name of ['ls-env-root', 'ls-env-', 'ls-immersive', 'ls-idle', 'ls-queue-peek']) assert.ok(host.includes(name), name);
    assert.ok(engine.includes('--ls-${k}') && engine.includes("['a', 'b', 'c', 'w', 'deep']"), 'palette variables');
});

test('the service worker shell lists every light show module', () => {
    const root = fileURLToPath(new URL('../../static/', import.meta.url));
    const sw = readFileSync(join(root, 'sw.js'), 'utf8');
    const listed = new Set([...sw.matchAll(/'(\/js\/[^']+\.js)'/g)].map((m) => m[1]));
    const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
        const rel = `${dir}/${name}`;
        return statSync(join(root, rel)).isDirectory() ? walk(rel) : name.endsWith('.js') ? [`/${rel}`] : [];
    });
    const missing = walk('js/lightshow').filter((f) => !listed.has(f));
    assert.deepEqual(missing, []);
    // (Environment packages are not part of the shell: they are cached as they are loaded.)
    const stale = [...listed].filter((f) => /^\/js\/(lightshow|vendor)\//.test(f)).filter((f) => {
        try { statSync(join(root, f)); return false; } catch (e) { return true; }
    });
    assert.deepEqual(stale, []);
});

// ------------------------------------------------------ Phase 1 regressions

test('clock: changing playbackRate mid-song re-anchors cleanly without teleporting', () => {
    const clock = new PlaybackClock();
    const audio = { currentTime: 0, paused: false, ended: false, seeking: false, readyState: 4, playbackRate: 1 };
    clock.update(audio, 0, 0);
    // Simulate 180 seconds of steady playback where currentTime kept up with wall time.
    audio.currentTime = 180;
    const before = clock.update(audio, 180, 0);
    assert.ok(Math.abs(before - 180) < 0.05);

    // User switches to 1.25x while currentTime hasn't ticked yet on this frame.
    audio.playbackRate = 1.25;
    const atSwitch = clock.update(audio, 180.016, 0);
    assert.equal(clock.jumped, false, 'speed change must not flag a seek jump');
    assert.ok(Math.abs(atSwitch - 180.02) < 0.05, `expected ~180.02s, got ${atSwitch}`);

    // One second later in wall time, media time should advance by 1.25s.
    const oneSecLater = clock.update(audio, 181.016, 0);
    assert.ok(Math.abs((oneSecLater - atSwitch) - 1.25) < 0.05, `expected +1.25s, got ${oneSecLater - atSwitch}`);
});

test('classic trail fade is framerate-independent (60 Hz vs 144 Hz)', () => {
    const captureAlpha = (dt) => {
        let lastStyle = '';
        const ctx = {
            globalCompositeOperation: '',
            set fillStyle(v) { lastStyle = v; },
            fillRect() {},
        };
        const r = Object.create(Renderer.prototype);
        Object.assign(r, { ctx, W: 100, H: 100 });
        r.begin(0.5, dt);
        return parseFloat(lastStyle.match(/rgba\(0,0,0,([^)]+)\)/)[1]);
    };
    const a60 = captureAlpha(1 / 60);
    const a144 = captureAlpha(1 / 144);
    const remain60 = Math.pow(1 - a60, 60);
    const remain144 = Math.pow(1 - a144, 144);
    assert.ok(Math.abs(remain60 - remain144) < 0.015, `1s retention diverged: 60Hz=${remain60}, 144Hz=${remain144}`);
});

test('live source onset detector works consistently at 60 Hz and 144 Hz', () => {
    const runAt = (hz) => {
        const src = new LiveSource(null, false);
        const dt = 1 / hz;
        let hits = 0;
        for (let i = 0; i < hz * 2; i++) {
            const now = i * dt;
            const hitNow = Math.abs(now - 1.0) < dt * 0.6;
            const level = hitNow ? 0.85 : 0.12;
            const h = src._onset(src.bands.kick, level, now, dt);
            if (h > 0) hits++;
        }
        return hits;
    };
    assert.equal(runAt(60), 1);
    assert.equal(runAt(144), 1);
});

test('classic slam cue routes through Conductor.flash (respects WCAG limiter & reduceFlashing)', () => {
    const root = fileURLToPath(new URL('../../static/', import.meta.url));
    const classicSrc = readFileSync(join(root, 'js/lightshow/environments/classic/index.js'), 'utf8');
    assert.ok(!classicSrc.includes('S.flashAmt ='), 'Classic must never mutate S.flashAmt directly');
    assert.ok(classicSrc.includes('S.flash(0.3 * I, P.w)'), 'slam cue must route through S.flash');
});

test('3D post-processing lowers bloom threshold on LDR UnsignedByte fallback', () => {
    const root = fileURLToPath(new URL('../../packages/', import.meta.url));
    const voyagePost = readFileSync(join(root, 'voyage/post.js'), 'utf8');
    const metroPost = readFileSync(join(root, 'metropolis/post.js'), 'utf8');
    assert.match(voyagePost, /this\.hdr \? 0\.95 : 0\.58/);
    assert.match(metroPost, /this\.hdr \? 1\.25 : 0\.62/);
});

// ------------------------------------------------------ Phase 2 (Score v3)

test('Score v3: supports variable meter (3/4), v3 envelopes (pan/vocal/bright), and v2 fallbacks', () => {
    const b64 = (vals) => Buffer.from(vals).toString('base64');
    const v3 = Score.from({
        v: 3, duration: 12, fps: 1, tempo: 120, meter: 3,
        beats: [0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0],
        downbeats: [0, 1.5, 3.0],
        env: {
            sub: b64([0, 0, 0]), bass: b64([0, 0, 0]), mid: b64([0, 0, 0]),
            high: b64([51, 51, 51]), air: b64([0, 0, 0]), rms: b64([128, 128, 128]), harm: b64([0, 0, 0]),
            pan: b64([0, 255, 128]), vocal: b64([0, 255, 0]), bright: b64([255, 0, 128]),
        },
        sections: [{ t0: 0, t1: 12, label: 'verse', energy: 0.5, group: 'A', rep: 0 }],
        events: [],
        profile: { genre: 'chill', intensity: 0.4 },
    });
    assert.equal(v3.meter, 3);
    assert.equal(v3.barAt(1.5), 1);
    const src3 = new ScoreSource(v3);
    const f3 = src3.frame(1.0, 0.9, false);
    assert.equal(f3.meter, 3);
    assert.equal(f3.beatInBar, 2);
    assert.ok(f3.bands.pan > 0.99);
    assert.ok(f3.bands.vocal > 0.99);
    assert.ok(f3.bands.bright < 0.01);

    // Legacy v2 score (no meter / pan / vocal / bright) still works cleanly with neutral defaults.
    const v2 = Score.from({
        v: 2, duration: 12, fps: 1, tempo: 120,
        beats: [0, 0.5, 1.0, 1.5, 2.0],
        downbeats: [0, 2.0],
        env: {
            sub: b64([0, 0]), bass: b64([0, 0]), mid: b64([0, 0]),
            high: b64([153, 153]), air: b64([0, 0]), rms: b64([128, 128]), harm: b64([0, 0]),
        },
        sections: [{ t0: 0, t1: 12, label: 'verse', energy: 0.5 }],
        events: [],
    });
    assert.equal(v2.meter, 4);
    const f2 = new ScoreSource(v2).frame(0.5, 0.4, false);
    assert.equal(f2.meter, 4);
    assert.equal(f2.bands.pan, 0.5);
    assert.equal(f2.bands.vocal, 0);
    assert.ok(Math.abs(f2.bands.bright - 0.6) < 0.01);
});

// ------------------------------------------------------ Phase 3 (OKLCH, Cover Palette, DNA, Sub-Phrases)

test('OKLCH colorimetry maintains uniform perceptual lightness and clean OKLab blends', () => {
    const yellow = sdk.oklch(0.72, 0.16, 105);
    const blue = sdk.oklch(0.72, 0.16, 260);
    const [Ly] = sdk.rgbToOklab(yellow);
    const [Lb] = sdk.rgbToOklab(blue);
    assert.ok(Math.abs(Ly - Lb) < 0.03, `expected uniform L, got yellow=${Ly.toFixed(3)} blue=${Lb.toFixed(3)}`);

    // Complementary mix in OKLab keeps higher lightness / chroma than muddy linear RGB.
    const cyan = sdk.oklch(0.74, 0.16, 195);
    const magenta = sdk.oklch(0.74, 0.16, 330);
    const mid = sdk.mixOklab(cyan, magenta, 0.5);
    const [Lm] = sdk.rgbToOklab(mid);
    assert.ok(Lm > 0.70, `OKLab midpoint preserved lightness (${Lm.toFixed(3)})`);
});

test('cover palette extraction finds vibrant primary & secondary hues and ignores greyscale', () => {
    // 64 orange-red pixels + 32 teal pixels + 16 neutral grey pixels
    const buf = new Uint8ClampedArray((64 + 32 + 16) * 4);
    let o = 0;
    const push = (r, g, b, count) => {
        for (let i = 0; i < count; i++) {
            buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = 255;
        }
    };
    push(240, 80, 40, 64);
    push(25, 200, 190, 32);
    push(120, 120, 120, 16);
    const pal = extractCoverPaletteFromPixels(buf);
    assert.ok(pal, 'extracted chromatic palette');
    assert.ok(pal.primaryHue > 15 && pal.primaryHue < 65, `primary orange-red hue=${pal.primaryHue}`);
    assert.ok(pal.secondaryHue > 160 && pal.secondaryHue < 225, `secondary teal hue=${pal.secondaryHue}`);

    // Pure greyscale image returns null
    const grey = new Uint8ClampedArray(16 * 4);
    for (let i = 0; i < 16; i++) {
        grey[i * 4] = 110; grey[i * 4 + 1] = 110; grey[i * 4 + 2] = 110; grey[i * 4 + 3] = 255;
    }
    assert.equal(extractCoverPaletteFromPixels(grey), null);

    // paletteFor honours 'cover', 'hybrid', and explicit pinHue
    const keyPal = sdk.paletteFor({ accentHue: 210, key: 'C', mode: 'major', label: 'chorus', genre: 'pop', paletteMode: 'key', coverPalette: pal });
    const covPal = sdk.paletteFor({ accentHue: 210, key: 'C', mode: 'major', label: 'chorus', genre: 'pop', paletteMode: 'cover', coverPalette: pal });
    const pinPal = sdk.paletteFor({ accentHue: 210, key: 'C', mode: 'major', label: 'chorus', genre: 'pop', paletteMode: 'cover', coverPalette: pal, pinHue: 120 });
    assert.notDeepEqual(keyPal.a, covPal.a);
    assert.notDeepEqual(covPal.a, pinPal.a);
});

test('per-song Visual DNA, 4-bar turnaround fills, and hi-hat density work deterministically', () => {
    const neutral = sdk.songDna(0);
    assert.deepEqual(neutral, { sceneOffset: 0, hueShift: 0, mirror: 1, chaseMul: 1 });
    const a1 = sdk.songDna(42);
    const a2 = sdk.songDna(42);
    const b1 = sdk.songDna(99);
    assert.deepEqual(a1, a2, 'same songId gives identical DNA');
    assert.notDeepEqual(a1, b1, 'different songs get distinct visual DNA');
    assert.ok(Math.abs(a1.hueShift) <= 14);

    // 4-bar verse at 120 BPM (bar = 2.0 s) with rapid 16th-note hi-hats around t = 7.6s (bar 3, phase 0.8)
    const b64 = (vals) => Buffer.from(vals).toString('base64');
    const hats = [7.1, 7.22, 7.35, 7.47, 7.6].map((t) => [t, 0.7]);
    const score = Score.from({
        v: 3, duration: 16, fps: 1, tempo: 120, meter: 4,
        beats: Array.from({ length: 33 }, (_, i) => i * 0.5),
        downbeats: Array.from({ length: 9 }, (_, i) => i * 2),
        onsets: { k: [], s: [], h: hats },
        env: {
            sub: b64([0, 0]), bass: b64([0, 0]), mid: b64([0, 0]),
            high: b64([0, 0]), air: b64([0, 0]), rms: b64([128, 128]), harm: b64([0, 0]),
        },
        sections: [{ t0: 0, t1: 16, label: 'verse', energy: 0.7 }],
        events: [],
        profile: { genre: 'hiphop', intensity: 0.8 },
    });
    const src = new ScoreSource(score);
    const early = src.frame(2.5, 2.4, false);  // bar 1
    assert.equal(early.turnaround, 0);
    assert.equal(early.hatDensity, 0);
    const fill = src.frame(7.6, 7.55, false);  // bar 3 (4th bar of phrase), barPhase = 0.8
    assert.ok(fill.turnaround > 0.5, `turnaround active at end of 4-bar sub-phrase (${fill.turnaround})`);
    assert.ok(fill.hatDensity >= 0.8, `hi-hat roll detected (${fill.hatDensity})`);
});

test('classic renderer uses lighter beams with screen halo and normalises gain across refresh rates', () => {
    const fills = [];
    const ops = [];
    const grad = { addColorStop() {} };
    const ctx = {
        _op: 'source-over',
        get globalCompositeOperation() { return this._op; },
        set globalCompositeOperation(v) { this._op = v; ops.push(v); },
        set fillStyle(v) { fills.push(v); },
        fillRect() {},
        createRadialGradient() { return grad; },
    };
    const fakeCanvas = { width: 100, height: 100, getContext: () => ctx };
    const r = new Renderer(fakeCanvas);
    r.W = 100; r.H = 100; r.floorY = 100; r.minDim = 100;
    r.begin(0.5, 1 / 60);
    assert.equal(ctx.globalCompositeOperation, 'lighter', 'beams and washes stay additive');
    const g60 = r.frameGain;
    const a60 = Number(fills.at(-1).match(/,([\d.]+)\)/)[1]);
    assert.ok(Math.abs(r.trailAlpha - a60) < 0.002);
    r.halo({ alpha: 0.8, r: 0.4, color: [0, 220, 240] }, 1);
    assert.ok(ops.includes('screen'), 'centre halo uses screen blending so it cannot clip to white');
    assert.equal(ctx.globalCompositeOperation, 'lighter', 'halo restores lighter for subsequent fixtures');
    r.begin(0.5, 1 / 144);
    const g144 = r.frameGain;
    const a144 = Number(fills.at(-1).match(/,([\d.]+)\)/)[1]);
    assert.ok(Math.abs(r.trailAlpha - a144) < 0.002);
    assert.ok(Math.abs(g60 - 1) < 1e-6);
    assert.ok(g144 < 0.6 && g144 > 0.4, `144 Hz frameGain scales down (${g144.toFixed(3)})`);
    // Steady-state equilibrium = frameGain / alpha must match across 60 Hz and 144 Hz.
    assert.ok(Math.abs((g60 / a60) - (g144 / a144)) < 0.02);
});

test('hardware bridge client forwards screen palette, hueShift, and triggers immediately on paletteKey or pause', () => {
    const hb = new HardwareBridgeClient();
    hb.enabledCount = 1;
    const sent = [];
    hb._send = (payload) => sent.push(payload);

    const c = new Conductor();
    c.songId = 12;
    const audioEl = { playbackRate: 1 };
    const f1 = frame({ scripted: true, section: { label: 'verse', idx: 0, key: 'C', mode: 'major' } });
    c.update(f1, PREFS, 1.0, 10.0, 0.016);
    hb.tick(c, audioEl, PREFS);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].songId, 12);
    assert.equal(sent[0].sectionIdx, 0);
    assert.equal(sent[0].hueShift, c.dna.hueShift);
    assert.deepEqual(sent[0].palette.a, c.palette.a.map(Math.round));

    // Within throttle window, same paletteKey does not spam
    c.update(f1, PREFS, 1.1, 10.1, 0.016);
    hb.tick(c, audioEl, PREFS);
    assert.equal(sent.length, 1);

    // Section / paletteKey change fires immediately even within throttle window
    const f2 = frame({ scripted: true, section: { label: 'drop', idx: 1, key: 'A', mode: 'minor' } });
    c.update(f2, PREFS, 1.15, 10.15, 0.016);
    hb.tick(c, audioEl, PREFS);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].sectionIdx, 1);

    // Pausing fires playing: false immediately, then goes quiet
    const f3 = frame({ scripted: true, running: false, section: { label: 'drop', idx: 1, key: 'A', mode: 'minor' } });
    c.update(f3, PREFS, 1.2, 10.2, 0.016);
    hb.tick(c, audioEl, PREFS);
    assert.equal(sent.length, 3);
    assert.equal(sent[2].playing, false);
    c.update(f3, PREFS, 1.2, 12.0, 0.016);
    hb.tick(c, audioEl, PREFS);
    assert.equal(sent.length, 3);
});
