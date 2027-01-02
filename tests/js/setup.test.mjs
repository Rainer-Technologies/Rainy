// First-run setup: the handwriting on the window and the music behind it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Estimate, roughly } from '../../static/js/setup/estimate.js';
import { DOODLES, fit, write } from '../../static/js/setup/handwriting.js';
import { chordNotes, CHORDS, SPARKLE, STEPS_PER_BAR, stepTime, TUNE } from '../../static/js/setup/soundtrack.js';

test('the finger can write every language Rainy speaks', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz' + 'àèéíïòóúüçñ' + 'ąćęłńóśźż' + 'âêîôûãõäëöåčšž';
    for (const text of [letters, letters.toUpperCase(), '0123456789', "hello, bones! ¡hola! cześć O'Neil? ¿a-b_c?", Object.values(DOODLES).join('')]) {
        const { strokes, missing } = write(text);
        assert.deepEqual(missing, [], `cannot write ${missing}`);
        assert.ok(strokes.every((s) => s.length > 1 && s.flat().every(Number.isFinite)));
    }
});

test('what it cannot write is reported, so the caller can use a font', () => {
    assert.deepEqual(write('a日b').missing, ['日']);
    assert.deepEqual(write('constructor').missing, []);
});

test('an accent takes the place of the dot', () => {
    assert.equal(write('i').strokes.length, 2);
    assert.equal(write('í').strokes.length, 2);
    assert.equal(write('ï').strokes.length, 3);
});

test('writing on keeps what was already written', () => {
    const before = write('Mari').strokes;
    const after = write('Marina').strokes;
    assert.deepEqual(after.slice(0, before.length), before);
});

test('text stays inside its box, in one line or two', () => {
    const box = { x: 100, y: 50, width: 400, height: 220 };
    for (const text of ['i', 'Rainy', 'gypsy jungle', 'una canción de lluvia', 'W'.repeat(40), DOODLES.cloud]) {
        const { strokes, size } = fit(text, box, { maxSize: 170 });
        assert.ok(size > 0 && size <= 170);
        for (const [x, y] of strokes.flat()) {
            assert.ok(x >= box.x - 12 && x <= box.x + box.width + 12, `${text}: x ${x}`);
            assert.ok(y >= box.y - 12 && y <= box.y + box.height + 12, `${text}: y ${y}`);
        }
    }
    assert.deepEqual(fit('   ', box).strokes, []);
});

test('the piece is well formed: eight bars, every note in its bar and in E flat', () => {
    const scale = new Set([3, 5, 7, 8, 10, 0, 2]);
    assert.equal(CHORDS.length, 8);
    for (const line of [TUNE, SPARKLE]) {
        assert.equal(line.length, CHORDS.length);
        for (const bar of line) {
            for (const [step, note] of bar) {
                assert.ok(step >= 0 && step < STEPS_PER_BAR);
                assert.ok(scale.has(note % 12), `note ${note} is out of key`);
            }
        }
    }
    for (const chord of CHORDS) {
        for (const note of [chord.bass, ...chord.pad, ...chord.keys]) assert.ok(scale.has(note % 12), `${chord.name}: ${note}`);
    }
});

test('the notes of the page come from the chord that is sounding', () => {
    for (const chord of CHORDS) {
        const own = new Set([...chord.pad, ...chord.keys].map((n) => n % 12));
        const notes = chordNotes(chord, 67, 94);
        assert.ok(notes.length >= 8);
        assert.ok(notes.every((n) => n >= 67 && n <= 94 && own.has(n % 12)));
    }
});

test('swing delays the off steps and never reorders them', () => {
    for (let i = 1; i < 64; i++) assert.ok(stepTime(i) > stepTime(i - 1));
    assert.ok(stepTime(1) - stepTime(0) > stepTime(2) - stepTime(1));
});

test('the wait is as long as the slowest task, and unknown until there is a pace', () => {
    const estimate = new Estimate();
    const at = (covers, lyrics, now) => estimate.update({
        covers: { done: covers, total: 10, active: covers < 10 },
        lyrics: { done: lyrics, total: 10, active: lyrics < 10 },
    }, now);
    assert.deepEqual(at(0, 0, 100), { share: 0, seconds: null });
    assert.equal(at(5, 1, 110).seconds, null, 'one song says nothing about the pace');
    const later = at(10, 2, 120);
    assert.equal(later.share, 0.6);
    assert.equal(later.seconds, 80);        // 2 lyrics in 20 s, 8 to go; the covers are over
    assert.deepEqual(at(10, 10, 200), { share: 1, seconds: 0 });
});

test('a task that gave up counts as over', () => {
    const { share, seconds } = new Estimate().update({ lyrics: { done: 3, total: 10, active: false } }, 5);
    assert.equal(share, 1);
    assert.equal(seconds, 0);
});

test('the time left is said in round numbers', () => {
    assert.equal(roughly(null), null);
    assert.deepEqual(roughly(45), { unit: 'soon', count: 1 });
    assert.deepEqual(roughly(12.4 * 60), { unit: 'minutes', count: 12 });
    assert.deepEqual(roughly(43 * 60), { unit: 'minutes', count: 45 });
    assert.deepEqual(roughly(3.2 * 3600), { unit: 'hours', count: 3 });
});
