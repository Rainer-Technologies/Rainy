/**
 * The music of the first-run setup, played live with Web Audio (no files).
 *
 * A slow piece in E flat heard from behind a fogged window: muffled at first,
 * it opens up as the glass clears, and every step of the setup adds a player.
 *
 *   level 0  rain, pad
 *   level 1  electric piano
 *   level 2  bass
 *   level 3  kick and hats
 *   level 4  snare and the music box that carries the tune
 *   level 5  a second music box line on top
 *
 * The chords are the royal road (IV, V, iii, vi), the progression half of the
 * anime songs of the 2000s are built on. Whatever the page plays on its own
 * (a key pressed, a step done) takes its notes from the chord that is
 * sounding, so it always fits.
 */
import { rainLoop } from './rain.js';

export const BPM = 74;
const STEP = 60 / BPM / 4;              // a sixteenth
export const STEPS_PER_BAR = 16;
const SWING = 0.17;                     // how late the off sixteenths are, in sixteenths
const LOOKAHEAD = 0.25;
const MASTER = 0.56;
/** How far the page's own sounds stand out from the music. */
const EFFECTS = 1.8;
/** [seconds, volume, place] of each loop of rain. */
const RAIN = [[13.7, 0.18, -0.35], [19.3, 0.18, 0.35]];

/** One bar each, as MIDI notes: bass, pad voicing (close, low) and piano voicing. */
export const CHORDS = [
    { name: 'Ab maj9', bass: 44, pad: [56, 60, 63, 67], keys: [60, 63, 67, 70] },
    { name: 'Bb 13', bass: 46, pad: [58, 62, 65, 67], keys: [62, 65, 67, 72] },
    { name: 'G m7', bass: 43, pad: [55, 58, 62, 65], keys: [58, 62, 65, 70] },
    { name: 'C m9', bass: 48, pad: [55, 58, 62, 63], keys: [58, 62, 63, 67] },
    { name: 'Ab maj9', bass: 44, pad: [56, 60, 63, 67], keys: [60, 63, 67, 72] },
    { name: 'Bb 13', bass: 46, pad: [58, 62, 65, 67], keys: [62, 65, 67, 74] },
    { name: 'Eb maj9', bass: 39, pad: [55, 58, 62, 65], keys: [58, 62, 65, 67] },
    { name: 'Eb 6/9', bass: 39, pad: [55, 58, 60, 65], keys: [58, 60, 65, 70] },
];

/** The tune, as [step in the bar, MIDI note, strength], bar by bar. */
export const TUNE = [
    [[4, 79, 0.8], [6, 77, 0.6], [8, 75, 0.9], [12, 72, 0.7]],
    [[2, 74, 0.7], [6, 75, 0.6], [8, 77, 0.9], [14, 74, 0.5]],
    [[4, 77, 0.7], [6, 74, 0.6], [8, 70, 0.9]],
    [[2, 72, 0.6], [4, 74, 0.7], [6, 75, 0.8], [10, 79, 0.9]],
    [[4, 82, 0.9], [6, 79, 0.7], [8, 75, 0.8], [12, 77, 0.6]],
    [[0, 79, 0.8], [6, 77, 0.6], [8, 74, 0.8], [12, 70, 0.6]],
    [[0, 75, 1.0], [6, 74, 0.5], [8, 70, 0.7]],
    [[8, 67, 0.5], [10, 70, 0.6], [12, 72, 0.6], [14, 74, 0.7]],
];

/** The second music box: what is left of each bar, an octave up and softer. */
export const SPARKLE = [
    [[14, 87]], [[10, 86]], [[12, 89], [14, 86]], [[14, 87]],
    [[14, 84]], [[14, 82]], [[4, 79], [10, 82], [12, 86]], [[2, 87], [4, 84]],
];

const KICK = [0, 7, 10];
const SNARE = [4, 12];
const PIANO = [[0, 1], [6, 0.55], [11, 0.7]];

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** The notes of a chord between two MIDI notes, low to high. */
export function chordNotes(chord, from, to) {
    const classes = new Set([...chord.pad, ...chord.keys].map((n) => n % 12));
    const notes = [];
    for (let n = from; n <= to; n++) if (classes.has(n % 12)) notes.push(n);
    return notes;
}

/** When step `i` of the piece starts, in seconds from its beginning, with the swing. */
export function stepTime(i) {
    return (i + (i % 2 ? SWING : 0)) * STEP;
}

export class Soundtrack {
    /** @param {{ context?: BaseAudioContext }} [options] context: for tests (an OfflineAudioContext) */
    constructor({ context = null } = {}) {
        this.ctx = context;
        this.offline = !!context;
        this.level = 0;
        this.openness = 0;
        this.muted = false;
        this.started = false;
        this.step = 0;
        /** What was scheduled and has not sounded yet: { time, type, note? } */
        this.events = [];
        this._loops = new Map();
    }

    static get supported() {
        return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
    }

    /** Work out the rain ahead, so that starting does not stutter. */
    prepare() {
        if (!Soundtrack.supported) return;
        RAIN.forEach(([seconds], i) => setTimeout(() => this._loop(seconds), 600 + i * 120));
    }

    _loop(seconds) {
        if (!this._loops.has(seconds)) this._loops.set(seconds, rainLoop(seconds));
        return this._loops.get(seconds);
    }

    /** Call from a click or a key press: browsers do not let a page play before one. */
    start() {
        if (this.started) return;
        if (!this.ctx) {
            if (!Soundtrack.supported) return;
            this.ctx = new (window.AudioContext || window.webkitAudioContext)();
            this.ctx.resume?.().catch(() => {});
        }
        this.started = true;
        this._build();
        const now = this.ctx.currentTime + 0.05;
        this._chime(now);
        this.origin = now + 2.6;
        if (this.offline) return;
        this._timer = setInterval(() => this.schedule(this.ctx.currentTime + LOOKAHEAD), 30);
        this._onVisibility = () => {
            if (document.hidden) this.ctx.suspend?.().catch(() => {});
            else this.ctx.resume?.().catch(() => {});
        };
        document.addEventListener('visibilitychange', this._onVisibility);
    }

    /** Write every note that starts before `until` (seconds of the context's clock). */
    schedule(until) {
        while (this.origin + stepTime(this.step) < until) {
            this._playStep(this.step, this.origin + stepTime(this.step));
            this.step += 1;
        }
    }

    /** The events that are sounding by now, once each: for the page to move with the music. */
    due() {
        if (!this.started || !this.events.length) return [];
        const now = this.ctx.currentTime;
        const ready = this.events.filter((e) => e.time <= now);
        if (ready.length) this.events = this.events.filter((e) => e.time > now);
        // The page may have been held back: what sounded a while ago is gone.
        return ready.filter((e) => now - e.time < 0.25);
    }

    get playing() {
        return this.started && !this.muted;
    }

    setMuted(muted) {
        this.muted = muted;
        if (!this.started) return;
        this._glide(this.out.gain, muted ? 0 : MASTER, 0.25);
    }

    /** Bring in the players up to this level (see the top of the file). */
    setLevel(level) {
        this.level = level;
        if (!this.started) return;
        for (const part of Object.values(this.parts)) {
            this._glide(part.gain, level >= part.from ? part.full : 0, 1.4);
        }
    }

    /** How clear the window is, 0 to 1: a fogged one muffles the music. */
    setOpenness(value) {
        this.openness = value;
        if (!this.started) return;
        this._glide(this.window.frequency, this._windowTone(), 2);
    }

    // ------------------------------------------------- what the page plays

    /** A raindrop that sings the next note of the chord: for typing. */
    key() {
        if (!this.playing) return;
        const notes = chordNotes(this._chord(), 74, 91);
        const jump = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 2));
        this._last = Math.max(0, Math.min(notes.length - 1, (this._last ?? 2) + jump));
        this._drop(this.ctx.currentTime, notes[this._last], 0.28, Math.random() * 0.8 - 0.4);
    }

    /** Step `index` of a run up the chord: for things that happen one after another. */
    rise(index, good = true) {
        if (!this.playing) return;
        const notes = chordNotes(this._chord(), good ? 67 : 51, 96);
        this._bell(this.ctx.currentTime, notes[Math.min(notes.length - 1, index)], good ? 0.28 : 0.2, 0.15, this.effects);
    }

    /** On to the next step, or back. */
    turn(forward = true) {
        if (!this.playing) return;
        const now = this.ctx.currentTime;
        const notes = chordNotes(this._chord(), 67, 84).slice(0, 4);
        if (!forward) notes.reverse();
        notes.forEach((n, i) => this._bell(now + i * 0.075, n, 0.19 - i * 0.015, -0.3 + i * 0.2, this.effects));
        this._clunk(now, 0.10, this.effects);
    }

    /** Something needs attention: a muffled knock, never a buzzer. */
    knock() {
        if (!this.playing) return;
        const now = this.ctx.currentTime;
        for (const [at, f] of [[0, 150], [0.13, 112]]) {
            const o = this._osc('sine', f, now + at);
            o.frequency.exponentialRampToValueAtTime(f * 0.6, now + at + 0.16);
            this._shape(o, now + at, [[0.006, 0.24], [0.2, 0]], this.effects);
            o.stop(now + at + 0.25);
        }
    }

    /** The button of a tape deck. */
    press() {
        if (this.playing) this._clunk(this.ctx.currentTime, 0.34, this.effects);
    }

    /** The window opens: a run to the top of the chord that rings on. */
    finale() {
        if (!this.playing) return;
        const now = this.ctx.currentTime;
        chordNotes(CHORDS[6], 58, 98).forEach((n, i) => this._bell(now + i * 0.055, n, 0.15, Math.sin(i) * 0.6, this.parts.box));
        for (const n of [39, 51, 58, 62, 65, 67, 74]) this._padVoice(now, n, 5, 0.06);
    }

    /** Fade out and let go of the audio device. */
    stop(seconds = 1.2) {
        if (!this.started) return;
        this._glide(this.out.gain, 0, seconds / 3);
        clearInterval(this._timer);
        if (this._onVisibility) document.removeEventListener('visibilitychange', this._onVisibility);
        setTimeout(() => this.ctx.close?.().catch(() => {}), seconds * 1000 + 100);
        this.started = false;
    }

    // ------------------------------------------------------------- the piece

    _chord() {
        const bar = Math.floor(Math.max(0, this.step - 1) / STEPS_PER_BAR);
        return CHORDS[bar % CHORDS.length];
    }

    _playStep(i, time) {
        const bar = Math.floor(i / STEPS_PER_BAR) % CHORDS.length;
        const at = i % STEPS_PER_BAR;
        const chord = CHORDS[bar];
        const { level } = this;
        const beat = STEP * 4;

        if (at === 0) for (const n of chord.pad) this._padVoice(time, n, beat * 4, 0.046);
        if (at % 4 === 0) this.events.push({ time, type: 'beat', strong: at === 0 || (level >= 4 && at === 8) });

        if (level >= 1) {
            for (const [on, strength] of PIANO) {
                if (on !== at) continue;
                // A hand, not a machine: the chord is rolled a little.
                chord.keys.forEach((n, k) => this._piano(time + k * 0.014, n, 0.088 * strength, beat * 1.9));
            }
        }
        if (level >= 2) {
            if (at === 0) this._bass(time, chord.bass, beat * 1.6, 0.30);
            if (at === 7) this._bass(time, chord.bass + 12, beat * 0.4, 0.16);
            if (at === 10) this._bass(time, chord.bass + (bar % 2 ? 7 : 12) - 12 + (chord.bass < 42 ? 12 : 0), beat * 1.2, 0.24);
        }
        if (level >= 3) {
            if (KICK.includes(at)) this._kick(time, at === 7 ? 0.34 : 0.56);
            if (at % 2 === 0) this._hat(time, at % 4 === 2 ? 0.055 : 0.03, at === 14 && bar % 2 === 1 ? 0.16 : 0.045);
            else if (at === 15 || at === 5) this._hat(time, 0.018, 0.03);
        }
        if (level >= 4) {
            if (SNARE.includes(at)) this._snare(time, 0.17);
            for (const [on, note, strength] of TUNE[bar]) {
                if (on !== at) continue;
                this._bell(time, note, 0.135 * strength, (note - 76) / 14, this.parts.box);
                this.events.push({ time, type: 'note', note });
            }
        }
        if (level >= 5) {
            for (const [on, note] of SPARKLE[bar]) {
                if (on !== at) continue;
                this._bell(time, note, 0.05, 0.5 - (note % 5) / 5, this.parts.sparkle);
                this.events.push({ time, type: 'note', note });
            }
        }
    }

    /** What you hear when it is switched on: the console in the dark living room. */
    _chime(time) {
        this._clunk(time, 0.4, this.ui);
        [39, 46, 51, 58, 62, 65, 67].forEach((n) => this._padVoice(time + 0.12, n, 3.4, 0.062));
        [70, 74, 77, 79, 86].forEach((n, i) => {
            this._bell(time + 0.35 + i * 0.17, n, 0.24 - i * 0.02, -0.5 + i * 0.25, this.ui);
            this.events.push({ time: time + 0.35 + i * 0.17, type: 'note', note: n });
        });
        this.events.push({ time: time + 0.15, type: 'beat', strong: true });
    }

    // ------------------------------------------------------------- the studio

    _windowTone() {
        return 520 * (30 ** this.openness);
    }

    _build() {
        const { ctx } = this;
        const now = ctx.currentTime;
        // players -> fogged window -> tape -> compressor -> out. The page's own
        // sounds skip the window; the rain goes straight out, so that nothing
        // in the music can make it dip.
        this.out = this._gain(0);
        this.out.gain.setValueAtTime(0, now);
        this.out.gain.linearRampToValueAtTime(this.muted ? 0 : MASTER, now + 0.08);
        const glue = ctx.createDynamicsCompressor();
        glue.threshold.value = -20;
        glue.ratio.value = 3;
        glue.attack.value = 0.012;
        glue.release.value = 0.22;
        glue.connect(this.out);
        this.out.connect(ctx.destination);

        // Wow and flutter: the speed of an old tape is never quite steady.
        const tape = ctx.createDelay(0.05);
        tape.delayTime.value = 0.012;
        for (const [rate, depth] of [[0.45, 0.00085], [6.2, 0.000045]]) {
            const lfo = this._osc('sine', rate, now);
            const amount = this._gain(depth);
            lfo.connect(amount);
            amount.connect(tape.delayTime);
        }
        tape.connect(glue);

        this.window = this._filter('lowpass', this._windowTone(), 0.4);
        this.window.connect(tape);

        // One room for everything.
        const reverb = ctx.createConvolver();
        reverb.buffer = this._impulse(2.9);
        const wet = this._gain(0.42);
        reverb.connect(wet);
        wet.connect(glue);
        const sendTo = (part, much) => {
            const amount = this._gain(much);
            part.connect(amount);
            amount.connect(reverb);
        };

        // Everything but the kick steps back when the kick lands.
        this.duck = this._gain(1);
        this.duck.connect(this.window);
        this.parts = {};
        for (const [name, full, from, target, send] of [
            ['pad', 0.95, 0, this.duck, 0.35], ['piano', 1.5, 1, this.duck, 0.28], ['bass', 0.5, 2, this.duck, 0],
            ['beat', 0.72, 3, this.window, 0.05], ['snare', 1, 4, this.window, 0.16],
            ['box', 1.55, 4, this.window, 0.6], ['sparkle', 1.3, 5, this.window, 0.8],
        ]) {
            const part = this._gain(this.level >= from ? full : 0);
            part.full = full;
            part.from = from;
            part.connect(target);
            if (send) sendTo(part, send);
            this.parts[name] = part;
        }
        // The page's own sounds are on this side of the glass.
        this.ui = this._gain(1);
        this.ui.connect(glue);
        sendTo(this.ui, 0.5);
        this.effects = this._gain(EFFECTS);
        this.effects.connect(this.ui);

        // A slow tremolo across the speakers, as in the old suitcase pianos.
        this.pianoIn = this._pan(0);
        if (this.pianoIn.pan) {
            const lfo = this._osc('sine', 1.15, now);
            const amount = this._gain(0.32);
            lfo.connect(amount);
            amount.connect(this.pianoIn.pan);
        }
        this.pianoIn.connect(this.parts.piano);
        this.padTone = this._filter('lowpass', 1250, 0.3);
        this.padTone.connect(this.parts.pad);

        this.noise = this._noise(3);
        this._rain(now);
    }

    /**
     * Light rain: two loops of different lengths, so the pair does not repeat
     * for minutes, each joined end to start without a seam (rain.js).
     */
    _rain(now) {
        const level = this._gain(0);
        level.gain.setValueAtTime(0, now);
        level.gain.linearRampToValueAtTime(1, now + 2.5);
        level.connect(this.out);
        for (const [seconds, volume, pan] of RAIN) {
            const source = this.ctx.createBufferSource();
            source.buffer = this._loop(seconds);
            source.loop = true;
            const place = this._pan(pan);
            const gain = this._gain(volume);
            source.connect(gain);
            gain.connect(place);
            place.connect(level);
            source.start(now);
        }
    }

    _padVoice(time, midi, length, volume) {
        for (const [type, detune, share] of [['triangle', -5, 1], ['sawtooth', 6, 0.30], ['sine', 0, 0.8]]) {
            const o = this._osc(type, hz(midi), time);
            o.detune.value = detune;
            this._shape(o, time, [[0.55, volume * share], [Math.max(0.1, length - 0.55), volume * share * 0.75], [0.9, 0]], this.padTone);
            o.stop(time + length + 1);
        }
    }

    /** An electric piano: a sine bent by another one, and the tick of the tine. */
    _piano(time, midi, volume, length) {
        const f = hz(midi);
        const carrier = this._osc('sine', f, time);
        const body = this._osc('sine', f, time);
        const bend = this.ctx.createGain();
        bend.gain.setValueAtTime(f * 1.5 * (0.5 + volume * 4), time);
        bend.gain.exponentialRampToValueAtTime(f * 0.10, time + 0.7);
        body.connect(bend);
        bend.connect(carrier.frequency);
        const tine = this._osc('sine', f * 7.01, time);
        this._shape(tine, time, [[0.002, volume * 0.13], [0.14, 0]], this.pianoIn);
        this._shape(carrier, time, [[0.006, volume], [0.28, volume * 0.55], [length, 0]], this.pianoIn);
        for (const o of [carrier, body, tine]) o.stop(time + length + 0.35);
    }

    _bass(time, midi, length, volume) {
        for (const [type, share] of [['sine', 1], ['triangle', 0.34]]) {
            const o = this._osc(type, hz(midi), time);
            this._shape(o, time, [[0.018, volume * share], [length * 0.7, volume * share * 0.7], [length * 0.4, 0]], this.parts.bass);
            o.stop(time + length * 1.2 + 0.1);
        }
    }

    _kick(time, volume) {
        const o = this._osc('sine', 118, time);
        o.frequency.exponentialRampToValueAtTime(46, time + 0.11);
        this._shape(o, time, [[0.004, volume], [0.26, 0]], this.parts.beat);
        o.stop(time + 0.32);
        const { gain } = this.duck;
        gain.setTargetAtTime(0.66, time, 0.012);
        gain.setTargetAtTime(1, time + 0.09, 0.13);
    }

    _snare(time, volume) {
        const noise = this._noiseSource(time, 0.25);
        const band = this._filter('bandpass', 1750, 0.7);
        noise.connect(band);
        this._shape(band, time, [[0.004, volume * 1.5], [0.17, 0]], this.parts.snare);
        const o = this._osc('triangle', 196, time);
        o.frequency.exponentialRampToValueAtTime(158, time + 0.08);
        this._shape(o, time, [[0.003, volume * 0.75], [0.09, 0]], this.parts.snare);
        o.stop(time + 0.15);
    }

    _hat(time, volume, length) {
        const noise = this._noiseSource(time, length + 0.05);
        const high = this._filter('highpass', 7200, 0.6);
        noise.connect(high);
        this._shape(high, time, [[0.002, volume], [length, 0]], this.parts.beat);
    }

    /** A music box: a struck comb, with its bright inharmonic partials gone at once. */
    _bell(time, midi, volume, pan, to) {
        const f = hz(midi);
        const place = this._pan(Math.max(-0.9, Math.min(0.9, pan)));
        place.connect(to);
        for (const [ratio, share, length] of [[1, 1, 1.5], [2.0, 0.22, 0.7], [3.01, 0.13, 0.32], [6.27, 0.07, 0.10]]) {
            if (f * ratio > 15000) continue;
            const o = this._osc('sine', f * ratio, time);
            this._shape(o, time, [[0.003, volume * share], [length, 0]], place);
            o.stop(time + length + 0.05);
        }
    }

    /** A drop into water: its pitch jumps up as the bubble closes. */
    _drop(time, midi, volume, pan) {
        const f = hz(midi);
        const o = this._osc('sine', f * 0.72, time);
        o.frequency.exponentialRampToValueAtTime(f, time + 0.045);
        const place = this._pan(pan);
        place.connect(this.effects);
        this._shape(o, time, [[0.004, volume], [0.22, 0]], place);
        o.stop(time + 0.3);
    }

    _clunk(time, volume, to) {
        for (const [at, f, share] of [[0, 1900, 0.7], [0.045, 820, 1]]) {
            const noise = this._noiseSource(time + at, 0.08);
            const band = this._filter('bandpass', f, 1.4);
            noise.connect(band);
            this._shape(band, time + at, [[0.001, volume * share], [0.045, 0]], to);
        }
        const o = this._osc('sine', 130, time + 0.045);
        o.frequency.exponentialRampToValueAtTime(70, time + 0.12);
        this._shape(o, time + 0.045, [[0.002, volume * 0.6], [0.09, 0]], to);
        o.stop(time + 0.2);
    }

    // ------------------------------------------------------------- parts

    _gain(value) {
        const g = this.ctx.createGain();
        g.gain.value = value;
        return g;
    }

    _filter(type, frequency, q) {
        const f = this.ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = frequency;
        f.Q.value = q;
        return f;
    }

    _pan(value) {
        // Old Safari has no StereoPannerNode: everything in the middle then.
        if (!this.ctx.createStereoPanner) return this._gain(1);
        const p = this.ctx.createStereoPanner();
        p.pan.value = value;
        return p;
    }

    _osc(type, frequency, time) {
        const o = this.ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(frequency, time);
        o.start(time);
        return o;
    }

    /** source -> envelope -> to. The envelope is a list of [seconds, level reached]. */
    _shape(source, time, points, to) {
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0, time);
        let at = time;
        for (const [seconds, level] of points) {
            at += seconds;
            g.gain.linearRampToValueAtTime(level, at);
        }
        source.connect(g);
        g.connect(to);
        return g;
    }

    _glide(param, value, seconds) {
        const now = this.ctx.currentTime;
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.setTargetAtTime(value, now, Math.max(0.01, seconds / 3));
    }

    _noise(seconds) {
        const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * seconds), this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        return buffer;
    }

    _noiseSource(time, length) {
        const s = this.ctx.createBufferSource();
        s.buffer = this.noise;
        s.start(time, Math.random() * (this.noise.duration - length - 0.05));
        s.stop(time + length);
        return s;
    }

    /** The room: noise that dies away, darker as it does. */
    _impulse(seconds) {
        const { ctx } = this;
        const length = Math.floor(ctx.sampleRate * seconds);
        const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const data = buffer.getChannelData(ch);
            let low = 0;
            for (let i = 0; i < length; i++) {
                const t = i / length;
                const k = 0.55 - 0.47 * t;
                low += ((Math.random() * 2 - 1) - low) * k;
                data[i] = low * (1 - t) ** 2.6;
            }
        }
        return buffer;
    }
}
