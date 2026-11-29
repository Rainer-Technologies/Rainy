// Metropolis infinite winding river & evolving districts unit tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Score } from '../../../static/js/lightshow/score.js';
import {
    RIVER_HALF_W, MAGLEV_OFFSET, BRIDGE_SPACING, CITADEL_OFFSET, PAL_COLS, ROWS_MAX, DRONE_FORM,
    speedFor, riverCenterX, riverSlopeX, bridgeWorldZ, citadelPos, minCitadelBridgeDist,
    droneFormFor, rowsFor, poolEnvelope, smoothRows, bakeEnvelopes, sectionPalettes, bakePalettes,
    lastEvent, lastHits,
} from '../world.js';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');

function song(duration = 60) {
    const frames = duration * 50;
    const flat = (v) => b64(new Uint8Array(frames).fill(v));
    const rms = new Uint8Array(frames);
    for (let i = 0; i < frames; i++) rms[i] = i / 50 >= 32 && i / 50 < 48 ? 240 : 60;
    const beats = [], downbeats = [], kicks = [];
    for (let t = 0; t < duration; t += 0.5) {
        beats.push(t);
        if (Math.round(t * 2) % 4 === 0) downbeats.push(t);
        kicks.push([t, 0.8]);
    }
    return Score.from({
        v: 2, duration, fps: 50, tempo: 120, tempoConf: 0.9, beats, downbeats,
        onsets: { k: kicks, s: [], h: [] },
        env: { sub: flat(100), bass: flat(100), mid: flat(100), high: flat(100), air: flat(100), rms: b64(rms), harm: flat(100) },
        sections: [
            { t0: 0, t1: 8, label: 'intro', energy: 0.2, key: 'C', mode: 'major' },
            { t0: 8, t1: 24, label: 'verse', energy: 0.5, key: 'C', mode: 'major' },
            { t0: 24, t1: 32, label: 'build', energy: 0.6, key: 'C', mode: 'major' },
            { t0: 32, t1: 48, label: 'drop', energy: 0.95, key: 'A', mode: 'minor' },
            { t0: 48, t1: 60, label: 'outro', energy: 0.2, key: 'A', mode: 'minor' },
        ],
        events: [{ t: 31.5, type: 'stop', dur: 0.4 }, { t: 32, type: 'drop' }, { t: 24, type: 'riser', dur: 8 }],
        profile: { genre: 'edm', intensity: 0.8 },
    });
}

test('peninsula Citadels never collide with bridges, river channel, or East maglev', () => {
    for (let k = -2; k <= 8; k++) {
        const c = citadelPos(k);
        const rx = riverCenterX(c.z);
        const lat = Math.abs(c.x - rx);
        assert.ok(lat >= RIVER_HALF_W + 24, `Citadel ${k} sits well outside the river channel`);
        if (c.side > 0) {
            assert.ok(lat >= MAGLEV_OFFSET + 20, `East Citadel ${k} clears the East maglev viaduct`);
        }
        assert.ok(minCitadelBridgeDist(k) >= 155, `Citadel ${k} is >= 155 units from every bridge`);
        assert.equal(c.z, bridgeWorldZ(k) + CITADEL_OFFSET);
    }
    assert.ok(Math.abs(riverSlopeX(0)) > 0.2, 'winding river curves organically');
    assert.equal(speedFor(120), 24);
});

test('district palettes bake evolving section heat, build tension & pre-drop blackouts', () => {
    const s = song();
    const pals = sectionPalettes(s, 210);
    const rows = rowsFor(60);
    const tex = bakePalettes(s, pals, rows);
    assert.equal(tex.length, rows * PAL_COLS * 4);
    const at = (t) => tex.subarray(Math.floor((t / 60) * rows) * PAL_COLS * 4, Math.floor((t / 60) * rows) * PAL_COLS * 4 + PAL_COLS * 4);
    assert.equal(at(40)[7], 255, 'drop district heat peaks');
    assert.ok(at(31)[11] > 200, 'build-up cyber-gorge tension peaks');
    assert.equal(at(31.7)[15], 255, 'pre-drop blackout canyon marked');
    assert.equal(at(30)[15], 0);
});

test('sky-drone formations, envelopes and seek-accurate events work cleanly', () => {
    assert.equal(droneFormFor('intro', 0), DRONE_FORM.HALO);
    assert.equal(droneFormFor('verse', 0), DRONE_FORM.HELIX);
    assert.equal(droneFormFor('build', 0), DRONE_FORM.VORTEX);
    assert.equal(droneFormFor('chorus', 0), DRONE_FORM.LOTUS);
    assert.equal(droneFormFor('drop', 0), DRONE_FORM.CROWN);

    const src = new Uint8Array(1000);
    src[503] = 255;
    assert.equal(poolEnvelope(src, 100)[50], 255);
    assert.deepEqual([...smoothRows(Uint8Array.from([0, 0, 0, 90, 0, 0, 0]), 1)], [0, 0, 30, 30, 30, 0, 0]);
    const s = song();
    assert.equal(bakeEnvelopes(song(600)).rows, ROWS_MAX);
    assert.equal(lastEvent(s, 'drop', 33).t, 32);
    assert.deepEqual(lastHits(s, 'k', 10.2, 4).map((h) => h[0]), [10, 9.5, 9, 8.5]);
});
