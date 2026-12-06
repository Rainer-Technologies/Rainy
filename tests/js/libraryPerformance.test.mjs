import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser globals for importing ES modules cleanly under Node
function installMinimalGlobals() {
    if (!globalThis.window) {
        const listeners = new Map();
        globalThis.window = {
            _listeners: listeners,
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) {
                listeners.get(type)?.delete(fn);
            },
            matchMedia: () => ({ matches: false }),
            innerHeight: 900,
        };
    }
    if (!globalThis.document) {
        globalThis.document = {
            documentElement: { lang: 'en' },
            querySelectorAll: () => [],
            getElementById: () => null,
            createElement: () => ({}),
        };
    }
    if (!globalThis.localStorage) {
        globalThis.localStorage = { getItem: () => null, setItem: () => {} };
    }
    if (!globalThis.navigator) {
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'en' },
            configurable: true,
        });
    }
    if (!globalThis.requestAnimationFrame) {
        let nextId = 1;
        globalThis.requestAnimationFrame = (cb) => {
            const id = nextId++;
            cb(performance.now());
            return id;
        };
        globalThis.cancelAnimationFrame = () => {};
    }
}

installMinimalGlobals();

const { Library } = await import('../../static/js/modules/library.js');
const { wireHorizontalShelf } = await import('../../static/js/modules/libraryStage.js');
const { LibraryWatcher } = await import('../../static/js/modules/libraryWatcher.js');

const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmt = (sec) => `${Math.floor((sec || 0) / 60)}:${String((sec || 0) % 60).padStart(2, '0')}`;

function makeSongs(count) {
    return Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        title: `Song ${i + 1}`,
        artist: `Artist ${(i % 5) + 1}`,
        album: `Album ${(i % 3) + 1}`,
        duration: 180 + i,
        cover_path: `covers/s_${i + 1}.jpg`,
    }));
}

test('Library.renderSections uses thumbnails, async decoding, and O(1) horizontal lookup without fade-in storm', () => {
    const songs = makeSongs(10);
    const sections = [
        { id: 'recently-added', title: 'Recently Added', type: 'horizontal', songs: [songs[7], songs[2]] },
        { id: 'all-songs', title: 'All Songs', type: 'grid', songs },
    ];
    const container = { innerHTML: '', querySelector: () => null };

    Library.renderSections(container, sections, songs, esc, fmt, 'default', {}, {}, {
        progressive: false,
        playingId: 3,
    });

    // Horizontal cards resolve exact global index in O(1) map
    assert.match(container.innerHTML, /data-index="7" data-id="8"/);
    assert.match(container.innerHTML, /data-index="2" data-id="3"/);
    // Thumbnails requested at 360px with async decoding and explicit dimensions
    assert.match(container.innerHTML, /\/api\/music\/cover\/covers%2Fs_1\.jpg\?w=360/);
    assert.match(container.innerHTML, /width="172" height="172"/);
    assert.match(container.innerHTML, /decoding="async"/);
    // No mass fade-in animation storm on individual song cards
    assert.doesNotMatch(container.innerHTML, /song-card fade-in/);
    assert.doesNotMatch(container.innerHTML, /song-card-horizontal fade-in/);
    // Active playing song is highlighted at initial render time
    assert.match(container.innerHTML, /song-card playing"[^>]*data-id="3"/);
});

test('Library.renderSections progressively streams large grids via IntersectionObserver', () => {
    const songs = makeSongs(130);
    const sections = [{ id: 'all-songs', title: 'All Songs', type: 'grid', songs }];

    let observerCallback = null;
    let disconnected = false;
    globalThis.IntersectionObserver = class {
        constructor(cb) { observerCallback = cb; }
        observe() {}
        disconnect() { disconnected = true; }
    };

    const appendedChunks = [];
    const sentinel = {
        className: '',
        setAttribute() {},
        remove() {},
        getBoundingClientRect: () => ({ top: 5000 }),
    };
    const prevDoc = globalThis.document;
    globalThis.document = {
        ...prevDoc,
        createElement: () => sentinel,
        getElementById: () => ({ getBoundingClientRect: () => ({ bottom: 900 }) }),
    };

    const gridEl = {
        insertAdjacentHTML(_pos, html) { appendedChunks.push(html); },
    };
    const sectionEl = {
        querySelector: (sel) => (sel === '.songs-grid-section' ? gridEl : null),
        appendChild() {},
    };
    const container = {
        innerHTML: '',
        querySelector: (sel) => (sel.includes('all-songs') ? sectionEl : null),
    };

    Library.renderSections(container, sections, songs, esc, fmt, 'default', {}, {}, { progressive: true });

    // Initial render only creates INITIAL_GRID_BATCH cards instead of all 130
    const initialCount = (container.innerHTML.match(/class="song-card"/g) || []).length;
    assert.equal(initialCount, Library.INITIAL_GRID_BATCH);
    assert.equal(appendedChunks.length, 0);

    // First intersection appends NEXT_GRID_BATCH cards
    observerCallback([{ isIntersecting: true }]);
    assert.equal(appendedChunks.length, 1);
    assert.equal((appendedChunks[0].match(/class="song-card"/g) || []).length, Library.NEXT_GRID_BATCH);
    assert.equal(disconnected, false);

    // Second intersection appends the remaining cards and disconnects observer
    observerCallback([{ isIntersecting: true }]);
    assert.equal(appendedChunks.length, 2);
    const remaining = 130 - Library.INITIAL_GRID_BATCH - Library.NEXT_GRID_BATCH;
    assert.equal((appendedChunks[1].match(/class="song-card"/g) || []).length, remaining);
    assert.equal(disconnected, true);

    delete globalThis.IntersectionObserver;
    globalThis.document = prevDoc;
});

test('wireHorizontalShelf attaches window drag listeners only while dragging and cleans up cleanly', () => {
    const makeEl = () => {
        const classes = new Set();
        const listeners = new Map();
        return {
            dataset: {},
            disabled: false,
            scrollLeft: 0,
            scrollWidth: 1200,
            clientWidth: 400,
            className: '',
            innerHTML: '',
            classList: {
                add: (c) => classes.add(c),
                remove: (c) => classes.delete(c),
                toggle: (c, force) => {
                    if (force === undefined) {
                        if (classes.has(c)) { classes.delete(c); return false; }
                        classes.add(c); return true;
                    }
                    if (force) classes.add(c); else classes.delete(c);
                    return Boolean(force);
                },
                contains: (c) => classes.has(c),
            },
            setAttribute() {},
            append() {},
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) {
                listeners.get(type)?.delete(fn);
            },
            dispatch(type, event) {
                for (const fn of [...(listeners.get(type) || [])]) fn(event);
            },
            scrollBy() {},
        };
    };

    const prevDoc = globalThis.document;
    globalThis.document = { ...prevDoc, createElement: () => makeEl() };
    const scroller = makeEl();
    const container = makeEl();
    container.querySelector = (sel) => (sel === '.horizontal-scroll-content' ? scroller : null);

    const beforeMoveCount = globalThis.window._listeners.get('pointermove')?.size || 0;
    const cleanup = wireHorizontalShelf(container);

    // Idle shelf must register ZERO window pointermove listeners (no leak!)
    assert.equal(globalThis.window._listeners.get('pointermove')?.size || 0, beforeMoveCount);
    // Initial rAF sync should detect right scrollability
    assert.equal(container.classList.contains('can-scroll-right'), true);
    assert.equal(container.classList.contains('can-scroll-left'), false);

    // Start mouse drag -> window listener attaches
    scroller.dispatch('pointerdown', {
        button: 0,
        pointerType: 'mouse',
        pointerId: 1,
        clientX: 200,
        target: { closest: () => null },
    });
    assert.equal(globalThis.window._listeners.get('pointermove')?.size || 0, beforeMoveCount + 1);

    // End drag -> window listener immediately detaches
    for (const fn of [...globalThis.window._listeners.get('pointerup')]) fn({});
    assert.equal(globalThis.window._listeners.get('pointermove')?.size || 0, beforeMoveCount);

    cleanup();
    assert.equal(container.dataset.shelfWired, undefined);
    globalThis.document = prevDoc;
});

test('LibraryWatcher adopts initial playlists baseline and cannot spin in a refresh loop', async () => {
    const prevDoc = globalThis.document;
    globalThis.document = { ...prevDoc, visibilityState: 'visible' };

    let fetchCount = 0;
    let loadCalls = 0;
    let playlistCalls = 0;
    let versionPayload = { songs: '10-10-55', playlists: 'abc123' };

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        if (String(url).includes('/api/music/library/version')) {
            fetchCount++;
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                json: async () => versionPayload,
            };
        }
        throw new Error(`Unexpected fetch: ${url}`);
    };

    try {
        const app = {
            user: { id: 1 },
            librarySongs: [{ id: 1 }],
            playlists: [{ id: 1, name: 'Test' }],
            async loadLibrary() {
                loadCalls++;
                // Intentionally simulate a stale response that fails to call noteSongsVersion
                return true;
            },
            async refreshPlaylists() {
                playlistCalls++;
                return true;
            },
        };

        const watcher = new LibraryWatcher(app);
        watcher.noteSongsVersion('10-10-55');

        // First poll after boot: playlists baseline is adopted without redundant refresh
        await watcher.check();
        assert.equal(fetchCount, 1);
        assert.equal(loadCalls, 0);
        assert.equal(playlistCalls, 0);

        // Second poll with same versions: still 0 refreshes
        await watcher.check();
        assert.equal(loadCalls, 0);
        assert.equal(playlistCalls, 0);

        // Songs version changes -> triggers silent reload once, then stabilizes
        // even if loadLibrary did not update _songsVersion itself.
        versionPayload = { songs: '11-11-66', playlists: 'abc123' };
        await watcher.check();
        assert.equal(loadCalls, 1);
        await watcher.check();
        assert.equal(loadCalls, 1);

        // Playlists version changes -> triggers refreshPlaylists once
        versionPayload = { songs: '11-11-66', playlists: 'def456' };
        await watcher.check();
        assert.equal(playlistCalls, 1);
        await watcher.check();
        assert.equal(playlistCalls, 1);
    } finally {
        globalThis.fetch = origFetch;
        globalThis.document = prevDoc;
    }
});
