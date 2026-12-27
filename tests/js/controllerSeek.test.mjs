import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Seeking from a player that controls another device (Rainy Connect) must seek
// that device, never the audio parked here.

const read = (p) => readFileSync(new URL(`../../static/js/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const source = read('player.js');

function method(name) {
    const start = source.search(new RegExp(`^    (get )?${name}\\(`, 'm'));
    assert.ok(start >= 0, `${name} exists`);
    return source.slice(start, source.indexOf('\n    }', start) + 6);
}

const METHODS = ['isControllerMode', '_progressDuration', 'seekTo', 'seekBy', '_startProgressDrag', '_moveProgressDrag',
    '_endProgressDrag', 'getProgressPercent'];

function makePlayer({ controlling }) {
    const Player = vm.runInNewContext(`(class { ${METHODS.map(method).join('\n')} })`, {
        connectLivePosition: (d) => d.position,
    });
    const p = new Player();
    p.sent = [];
    p.audio = { duration: 300, currentTime: 20 };
    p.formatTime = String;
    p.progressBar = {
        classList: { add() { }, remove() { } },
        querySelector: () => null,
        getBoundingClientRect: () => ({ left: 100, width: 200 }),
    };
    p.isDraggingProgress = false;
    p._controllerTarget = controlling ? { device_id: 'desktop' } : null;
    p._controllerState = controlling ? { duration: 200, position: 50, is_playing: true } : null;
    p._controllerEcho = (c) => Object.assign(p._controllerState, c);
    p._controllerCommand = (name, args) => p.sent.push([name, args.position]);
    return p;
}

const at = (clientX) => ({ clientX, preventDefault() { } });

function drag(p, ...xs) {
    p._startProgressDrag(at(xs[0]), p.progressBar);
    for (const x of xs.slice(1)) p._moveProgressDrag(at(x));
    p._endProgressDrag();
}

test('the progress bar seeks the controlled device', () => {
    const p = makePlayer({ controlling: true });
    drag(p, 200); // a click: halfway
    drag(p, 100, 150, 250); // a drag: three quarters
    assert.deepEqual(p.sent, [['seek', 100], ['seek', 150]]);
    assert.equal(p.audio.currentTime, 20, 'the local audio stays where it was');
    assert.equal(p.isDraggingProgress, false);
});

test('it works with no song loaded here', () => {
    const p = makePlayer({ controlling: true });
    p.audio = { duration: NaN, currentTime: 0 };
    drag(p, 200);
    assert.deepEqual(p.sent, [['seek', 100]]);
});

test('without a controlled device it seeks here', () => {
    const p = makePlayer({ controlling: false });
    drag(p, 100, 200);
    assert.equal(p.audio.currentTime, 150);
    p.seekBy(10);
    assert.equal(p.audio.currentTime, 160);
    p.seekBy(-500);
    assert.equal(p.audio.currentTime, 0);
    assert.deepEqual(p.sent, []);
});

test('a drag is dropped when control ends during it', () => {
    const p = makePlayer({ controlling: true });
    p._startProgressDrag(at(200), p.progressBar);
    p._controllerTarget = p._controllerState = null;
    p._endProgressDrag();
    assert.equal(p.audio.currentTime, 20);
    assert.equal(p.isDraggingProgress, false);
    assert.deepEqual(p.sent, []);
});

test('skipping back and forth goes to the device, within the song', () => {
    const p = makePlayer({ controlling: true });
    p.seekBy(10);
    p.seekBy(1000);
    assert.deepEqual(p.sent, [['seek', 60], ['seek', 200]]);
});

test('shortcuts, media keys and lyrics go through the same seek', () => {
    for (const file of ['modules/keyboardShortcuts.js', 'modules/mediaSession.js']) {
        assert.doesNotMatch(read(file), /\.currentTime = /, `${file} moves the local audio itself`);
    }
    const click = source.slice(source.indexOf("querySelectorAll('.fs-lyric-line').forEach"));
    assert.match(click.slice(0, 700), /this\.seekTo\(t\)/);
});
