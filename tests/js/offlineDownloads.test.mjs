import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser globals for importing ES modules cleanly under Node
function installMinimalGlobals() {
    if (!globalThis.window) {
        globalThis.window = {
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() { return true; },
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
        const store = new Map();
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: (k) => store.delete(k),
        };
    }
    if (!globalThis.navigator) {
        Object.defineProperty(globalThis, 'navigator', {
            value: { language: 'en', onLine: true },
            configurable: true,
        });
    }
    // Node ships a real createObjectURL; stub it unconditionally so the
    // test can tell a stored blob URL apart from a server URL.
    let nextBlobUrl = 1;
    globalThis.URL.createObjectURL = () => `blob:test-${nextBlobUrl++}`;
    globalThis.URL.revokeObjectURL = () => {};
}

installMinimalGlobals();

const {
    OFFLINE_SOFT_CAP_BYTES,
    formatBytes,
    quotaStatus,
    mapSongToRecord,
    selectEvictionCandidates,
    isStaleDownload,
    filterOfflineSongs,
    OfflineDownloads,
} = await import('../../static/js/services/offline.js');

const song = (id, overrides = {}) => ({
    id,
    path: `music/song-${id}.mp3`,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    track: 1,
    year: '2024',
    genre: 'Rock',
    cover_path: `covers/s_${id}.jpg`,
    tempo_bpm: 120,
    ...overrides,
});

test('formatBytes renders B / KB / MB / GB', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
    assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.00 GB');
});

test('quotaStatus warns at 80% of the 2 GB cap and reports full at the cap', () => {
    assert.equal(OFFLINE_SOFT_CAP_BYTES, 2 * 1024 * 1024 * 1024);
    const half = quotaStatus(OFFLINE_SOFT_CAP_BYTES / 2);
    assert.equal(half.warn, false);
    assert.equal(half.full, false);
    assert.equal(Math.round(half.percent), 50);

    const almost = quotaStatus(Math.ceil(OFFLINE_SOFT_CAP_BYTES * 0.8));
    assert.equal(almost.warn, true);
    assert.equal(almost.full, false);

    const full = quotaStatus(OFFLINE_SOFT_CAP_BYTES);
    assert.equal(full.warn, true);
    assert.equal(full.full, true);
});

test('mapSongToRecord keeps the full SongModel and download metadata', () => {
    const audioBlob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });
    const record = mapSongToRecord(song(7), {
        audioBlob,
        mime: 'audio/mpeg',
        coverBlob: new Blob(['cover'], { type: 'image/webp' }),
        userId: 42,
        sourcePlaylistIds: [3],
        now: 1000,
    });
    assert.equal(record.songId, 7);
    assert.equal(record.song.title, 'Song 7');
    assert.equal(record.song.cover_path, 'covers/s_7.jpg');
    assert.equal(record.sizeBytes, audioBlob.size);
    assert.equal(record.downloadedByUserId, 42);
    assert.deepEqual(record.sourcePlaylistIds, [3]);
    assert.equal(record.downloadedAt, 1000);
    assert.equal(record.lastPlayedAt, 1000);
});

test('selectEvictionCandidates frees the oldest-played first and never evicts the queue', () => {
    const records = [
        { songId: 1, sizeBytes: 10, lastPlayedAt: 300 },
        { songId: 2, sizeBytes: 10, lastPlayedAt: 100 },
        { songId: 3, sizeBytes: 10, lastPlayedAt: 200 },
    ];
    // 20 bytes needed: the two oldest (2, then 3).
    assert.deepEqual(
        selectEvictionCandidates(records, { targetBytes: 20 }).map((r) => r.songId),
        [2, 3]);
    // The oldest is in the current queue: skip it, take the next two.
    assert.deepEqual(
        selectEvictionCandidates(records, { excludeIds: new Set([2]), targetBytes: 20 }).map((r) => r.songId),
        [3, 1]);
    // Not enough evictable storage: pick nothing rather than a partial set.
    assert.deepEqual(selectEvictionCandidates(records, { targetBytes: 100 }), []);
    assert.deepEqual(selectEvictionCandidates(records, { targetBytes: 0 }), []);
});

test('isStaleDownload flags other accounts and songs that left the library', () => {
    const library = new Set([1, 2]);
    assert.equal(isStaleDownload({ songId: 1, downloadedByUserId: 5 }, library, 5), false);
    assert.equal(isStaleDownload({ songId: 9, downloadedByUserId: 5 }, library, 5), true);
    assert.equal(isStaleDownload({ songId: 1, downloadedByUserId: 6 }, library, 5), true);
});

test('filterOfflineSongs matches title, artist and album, case-insensitively', () => {
    const records = [
        { song: song(1, { title: 'Rainy Day', artist: 'A' }) },
        { song: song(2, { title: 'Sunny', artist: 'Rainy Band' }) },
        { song: song(3, { title: 'Other', album: 'Rainy Nights' }) },
        { song: song(4, { title: 'Other', artist: 'Nobody' }) },
    ];
    assert.deepEqual(filterOfflineSongs(records, 'rainy').map((r) => r.song.id), [1, 2, 3]);
    assert.equal(filterOfflineSongs(records, '').length, 4);
});

// --- Fake IndexedDB: enough of the API for the OfflineDownloads class. ---

class FakeRequest {
    constructor(result) {
        this.result = result;
        queueMicrotask(() => this.onsuccess?.());
    }
}

class FakeStore {
    constructor(map) { this.map = map; }
    get(key) { return new FakeRequest(this.map.get(key)); }
    getAll() { return new FakeRequest([...this.map.values()]); }
    getAllKeys() { return new FakeRequest([...this.map.keys()]); }
    put(value) {
        this.map.set(value.songId ?? value.playlistId ?? value.key, value);
        return new FakeRequest(undefined);
    }
    delete(key) { this.map.delete(key); return new FakeRequest(undefined); }
    clear() { this.map.clear(); return new FakeRequest(undefined); }
}

class FakeTransaction {
    constructor(stores) {
        this.stores = stores;
        queueMicrotask(() => this.oncomplete?.());
    }
    objectStore(name) { return this.stores[name]; }
}

class FakeDatabase {
    constructor() {
        this.maps = { songs: new Map(), playlists: new Map(), meta: new Map() };
        this.objectStoreNames = { contains: () => true };
    }
    createObjectStore() {}
    transaction(names) {
        const list = Array.isArray(names) ? names : [names];
        const stores = {};
        for (const name of list) stores[name] = new FakeStore(this.maps[name]);
        return new FakeTransaction(stores);
    }
}

function installFakeIndexedDB(db) {
    globalThis.indexedDB = {
        open: () => {
            const req = {};
            queueMicrotask(() => {
                req.result = db;
                req.onupgradeneeded?.();
                req.onsuccess?.();
            });
            return req;
        },
    };
}

function installFakeFetch(audioBytes = 'fake-audio-bytes') {
    const bytes = new TextEncoder().encode(audioBytes);
    globalThis.fetch = async (url) => {
        if (String(url).includes('/api/music/stream/')) {
            return {
                ok: true,
                status: 200,
                headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(bytes.length) : 'audio/mpeg') },
                body: {
                    getReader: () => {
                        let sent = false;
                        return {
                            read: async () => {
                                if (sent) return { done: true, value: undefined };
                                sent = true;
                                return { done: false, value: bytes };
                            },
                        };
                    },
                },
                blob: async () => new Blob([bytes], { type: 'audio/mpeg' }),
            };
        }
        if (String(url).includes('/api/music/cover/')) {
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'image/webp' },
                blob: async () => new Blob(['fake-cover'], { type: 'image/webp' }),
            };
        }
        throw new Error(`Unexpected fetch: ${url}`);
    };
}

test('OfflineDownloads stores a song and serves it back as a blob URL', async () => {
    const db = new FakeDatabase();
    installFakeIndexedDB(db);
    installFakeFetch();

    const offline = new OfflineDownloads();
    const progress = [];
    const record = await offline.downloadSong(song(7), {
        userId: 42,
        onProgress: (p) => progress.push(p),
    });

    assert.equal(record.songId, 7);
    assert.equal(record.song.title, 'Song 7');
    assert.equal(record.mime, 'audio/mpeg');
    assert.equal(record.sizeBytes, new TextEncoder().encode('fake-audio-bytes').length);
    assert.equal(record.downloadedByUserId, 42);
    assert.ok(progress.length > 0);
    assert.equal(progress.at(-1).loaded, record.sizeBytes);

    assert.equal(await offline.isDownloaded(7), true);
    assert.equal(offline.isDownloadedSync(7), true);
    assert.equal(await offline.isDownloaded(8), false);

    const audioUrl = await offline.getAudioUrl(7);
    assert.match(audioUrl, /^blob:test-/);
    // Second call reuses the same object URL instead of minting a new one.
    assert.equal(await offline.getAudioUrl(7), audioUrl);

    const coverUrl = await offline.getCoverUrl(7);
    assert.match(coverUrl, /^blob:test-/);
    assert.equal(offline.getCoverUrlSync(7), coverUrl);

    const usage = await offline.usage(42);
    assert.equal(usage.count, 1);
    assert.equal(usage.usedBytes, record.sizeBytes);

    const listed = await offline.listSongs(42);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].song.title, 'Song 7');
    // Another account never sees this device's downloads.
    assert.equal((await offline.listSongs(99)).length, 0);

    await offline.removeSong(7);
    assert.equal(await offline.isDownloaded(7), false);
    assert.equal((await offline.listSongs(42)).length, 0);
});

test('OfflineDownloads downloads a playlist sequentially and prunes stale songs', async () => {
    const db = new FakeDatabase();
    installFakeIndexedDB(db);
    installFakeFetch();

    const offline = new OfflineDownloads();
    const result = await offline.downloadPlaylist(
        { id: 3, name: 'Road Trip' },
        [song(1), song(2)],
        { userId: 42 },
    );
    assert.deepEqual(result, { downloaded: 2, skipped: 0, failed: [], total: 2 });

    const playlists = await offline.listPlaylists(42);
    assert.equal(playlists.length, 1);
    assert.equal(playlists[0].name, 'Road Trip');
    assert.deepEqual(playlists[0].songIds, [1, 2]);

    // Song 2 left the library: the next online sync prunes only that one.
    const removed = await offline.pruneStale([song(1)], 42);
    assert.deepEqual(removed, [2]);
    assert.equal(await offline.isDownloaded(1), true);
    assert.equal(await offline.isDownloaded(2), false);

    await offline.clearAll(42);
    assert.equal((await offline.listSongs(42)).length, 0);
    assert.equal((await offline.listPlaylists(42)).length, 0);
});
