/**
 * Rainy offline downloads — YouTube-style "watch later, offline" for the
 * web app: while online, a song (or a whole playlist) is fetched once and
 * stored on this device; with no connection the app still loads from the
 * cached shell and the downloaded songs keep playing.
 *
 * Storage: IndexedDB, not the service worker's Cache Storage. A blob URL
 * created from an IndexedDB blob seeks natively in <audio>, so the service
 * worker never has to parse Range requests for audio. The service worker
 * keeps caching only the app shell (see static/sw.js); /api/ stays uncached.
 *
 * Downloads are per-device, tagged with the account that downloaded them,
 * and are only ever a local cache of songs that account could already
 * play — nothing here weakens Flask auth or caches credentials.
 */
import { Logger } from '../helper/logger.js';

export const OFFLINE_DB_NAME = 'rainy-offline';
export const OFFLINE_DB_VERSION = 1;
/** Soft cap for downloaded audio on one device (2 GB). */
export const OFFLINE_SOFT_CAP_BYTES = 2 * 1024 * 1024 * 1024;
export const OFFLINE_WARN_FRACTION = 0.8;
export const OFFLINE_AUTO_EVICT_KEY = 'rainy-offline-auto-evict';
export const OFFLINE_LAST_USER_KEY = 'rainy-offline-last-user';

/**
 * A service error is a network failure (fetch threw / the server could not
 * be reached at all) when the ResponseError it carries has no Response.
 * HTTP errors (401, 404, 500, …) always carry one.
 * @param {any} error
 * @returns {boolean}
 */
export function isNetworkError(error) {
    return !!error && 'response' in error && error.response === null;
}

/** @param {number} bytes @returns {string} */
export function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * @param {number} usedBytes
 * @param {number} [capBytes]
 * @returns {{ usedBytes: number, capBytes: number, percent: number, warn: boolean, full: boolean }}
 */
export function quotaStatus(usedBytes, capBytes = OFFLINE_SOFT_CAP_BYTES) {
    const used = Math.max(0, Number(usedBytes) || 0);
    const cap = Math.max(1, Number(capBytes) || OFFLINE_SOFT_CAP_BYTES);
    return {
        usedBytes: used,
        capBytes: cap,
        percent: (used / cap) * 100,
        warn: used >= cap * OFFLINE_WARN_FRACTION,
        full: used >= cap,
    };
}

/**
 * Build the IndexedDB record for a downloaded song. Pure: safe to unit test.
 * @param {import('./music.js').SongModel} song
 * @param {{ audioBlob: Blob, mime: string, coverBlob?: Blob | null, userId: number, sourcePlaylistIds?: number[], now?: number }} opts
 */
export function mapSongToRecord(song, opts) {
    const now = opts.now ?? Date.now();
    return {
        songId: Number(song.id),
        song: {
            id: Number(song.id),
            path: song.path || '',
            title: song.title || '',
            artist: song.artist || '',
            album: song.album || '',
            duration: song.duration ?? 0,
            track: song.track ?? 0,
            year: song.year || '',
            genre: song.genre || '',
            cover_path: song.cover_path || '',
            tempo_bpm: song.tempo_bpm ?? null,
        },
        audioBlob: opts.audioBlob,
        mime: opts.mime || 'audio/mpeg',
        sizeBytes: opts.audioBlob ? opts.audioBlob.size : 0,
        coverBlob: opts.coverBlob || null,
        downloadedAt: now,
        lastPlayedAt: now,
        downloadedByUserId: opts.userId ?? null,
        sourcePlaylistIds: [...(opts.sourcePlaylistIds || [])],
    };
}

/**
 * Pick the least-recently-played downloads to evict until at least
 * `targetBytes` would be freed. Never picks an id in `excludeIds`
 * (e.g. songs in the current queue).
 * @param {Array<{ songId: number, sizeBytes: number, lastPlayedAt: number }>} records
 * @param {{ excludeIds?: Set<number> | number[], targetBytes: number }} opts
 * @returns {Array<{ songId: number, sizeBytes: number, lastPlayedAt: number }>}
 */
export function selectEvictionCandidates(records, opts) {
    const exclude = new Set(opts.excludeIds || []);
    const target = Math.max(0, Number(opts.targetBytes) || 0);
    if (target <= 0) return [];
    const sorted = [...records]
        .filter((r) => !exclude.has(Number(r.songId)))
        .sort((a, b) => (a.lastPlayedAt || 0) - (b.lastPlayedAt || 0));
    const picked = [];
    let freed = 0;
    for (const record of sorted) {
        if (freed >= target) break;
        picked.push(record);
        freed += Number(record.sizeBytes) || 0;
    }
    return freed >= target ? picked : [];
}

/**
 * A download is stale when it belongs to another account, or its song is
 * no longer in this account's library (removed, or access revoked).
 * @param {{ songId: number, downloadedByUserId: number }} record
 * @param {Set<number>} librarySongIds
 * @param {number} userId
 */
export function isStaleDownload(record, librarySongIds, userId) {
    if (record.downloadedByUserId != null && Number(record.downloadedByUserId) !== Number(userId)) return true;
    return !librarySongIds.has(Number(record.songId));
}

/**
 * Filter downloaded records by a free-text query over title / artist / album.
 * @param {Array<{ song: import('./music.js').SongModel }>} records
 * @param {string} query
 */
export function filterOfflineSongs(records, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [...records];
    return records.filter((record) => {
        const song = record.song || {};
        return [song.title, song.artist, song.album]
            .some((field) => String(field || '').toLowerCase().includes(q));
    });
}

function idbRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
    });
}

function idbTransactionDone(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
}

function guessMime(song, response) {
    const fromResponse = response?.headers?.get('content-type');
    if (fromResponse) return fromResponse.split(';')[0].trim();
    const ext = String(song?.path || '').split('.').pop()?.toLowerCase();
    const byExt = {
        mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg',
        opus: 'audio/opus', m4a: 'audio/mp4', aac: 'audio/aac', wma: 'audio/x-ms-wma',
    };
    return byExt[ext] || 'audio/mpeg';
}

export class OfflineDownloads {
    constructor() {
        this._dbPromise = null;
        /** Song ids downloaded on this device (in-memory index, no IDB read). */
        this._downloadedIds = new Set();
        this._indexLoaded = false;
        /** songId -> blob: URL for audio already handed to <audio>. */
        this._audioUrls = new Map();
        /** songId -> blob: URL for a cover already handed to an <img>. */
        this._coverUrls = new Map();
        /** songId -> in-flight download promise (one download per song). */
        this._inFlight = new Map();
    }

    /** @returns {Promise<IDBDatabase>} */
    async open() {
        if (this._dbPromise) return this._dbPromise;
        if (typeof indexedDB === 'undefined') {
            throw new Error('IndexedDB is not available in this browser');
        }
        this._dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('songs')) {
                    db.createObjectStore('songs', { keyPath: 'songId' });
                }
                if (!db.objectStoreNames.contains('playlists')) {
                    db.createObjectStore('playlists', { keyPath: 'playlistId' });
                }
                if (!db.objectStoreNames.contains('meta')) {
                    db.createObjectStore('meta', { keyPath: 'key' });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Could not open offline storage'));
        });
        return this._dbPromise;
    }

    /** Load the in-memory id index once; cheap, and keeps isDownloadedSync honest. */
    async ensureIndex() {
        if (this._indexLoaded) return;
        try {
            const db = await this.open();
            const keys = await idbRequest(db.transaction('songs', 'readonly').objectStore('songs').getAllKeys());
            this._downloadedIds = new Set((keys || []).map(Number));
        } catch (e) {
            Logger.warn('Offline downloads index could not be loaded:', e);
        }
        this._indexLoaded = true;
    }

    /** Sync check against the in-memory index (call ensureIndex() first). */
    isDownloadedSync(songId) {
        return this._downloadedIds.has(Number(songId));
    }

    async isDownloaded(songId) {
        await this.ensureIndex();
        return this.isDownloadedSync(songId);
    }

    _emit(action, detail = {}) {
        if (typeof window === 'undefined') return;
        window.dispatchEvent(new CustomEvent('rainy:offline-changed', {
            detail: { action, ...detail },
        }));
    }

    _revokeUrls(songId) {
        const id = Number(songId);
        for (const map of [this._audioUrls, this._coverUrls]) {
            const url = map.get(id);
            if (url) {
                try { URL.revokeObjectURL(url); } catch (e) { /* already revoked */ }
                map.delete(id);
            }
        }
    }

    /** Revoke the audio blob URL for a song (e.g. when the player moves on). */
    revokeAudioUrl(songId) {
        const url = this._audioUrls.get(Number(songId));
        if (url) {
            try { URL.revokeObjectURL(url); } catch (e) { /* already revoked */ }
            this._audioUrls.delete(Number(songId));
        }
    }

    /** @returns {Promise<Array>} records, newest download first. */
    async listSongs(userId = null) {
        const db = await this.open();
        const records = await idbRequest(
            db.transaction('songs', 'readonly').objectStore('songs').getAll());
        const filtered = (records || []).filter((r) =>
            userId == null || r.downloadedByUserId == null || Number(r.downloadedByUserId) === Number(userId));
        filtered.sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
        return filtered;
    }

    async listPlaylists(userId = null) {
        const db = await this.open();
        const records = await idbRequest(
            db.transaction('playlists', 'readonly').objectStore('playlists').getAll());
        const filtered = (records || []).filter((r) =>
            userId == null || r.downloadedByUserId == null || Number(r.downloadedByUserId) === Number(userId));
        filtered.sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
        return filtered;
    }

    async getRecord(songId) {
        const db = await this.open();
        return idbRequest(
            db.transaction('songs', 'readonly').objectStore('songs').get(Number(songId)));
    }

    /** @returns {Promise<{ usedBytes: number, count: number }>} */
    async usage(userId = null) {
        const records = await this.listSongs(userId);
        return {
            usedBytes: records.reduce((sum, r) => sum + (Number(r.sizeBytes) || 0), 0),
            count: records.length,
        };
    }

    /**
     * Fetch the full audio file (no Range header — the server answers 200
     * with the whole file) plus its cover, and store both in IndexedDB.
     * @param {import('./music.js').SongModel} song
     * @param {{ userId: number, onProgress?: (p: { loaded: number, total: number | null }) => void, sourcePlaylistIds?: number[], excludeIds?: Set<number> }} opts
     */
    async downloadSong(song, opts) {
        const songId = Number(song?.id);
        if (!Number.isFinite(songId)) throw new Error('Cannot download a song without an id');
        if (this._inFlight.has(songId)) return this._inFlight.get(songId);

        const task = this._downloadSong(song, opts || {});
        this._inFlight.set(songId, task);
        try {
            return await task;
        } finally {
            this._inFlight.delete(songId);
        }
    }

    async _downloadSong(song, opts) {
        const songId = Number(song.id);
        const userId = opts.userId ?? null;
        await this.ensureIndex();
        if (this.isDownloadedSync(songId)) {
            return this.getRecord(songId);
        }

        // The full file, in one go: Range requests would only fetch a slice.
        const response = await fetch(`/api/music/stream/${songId}`, {
            credentials: 'same-origin',
        });
        if (!response.ok) {
            throw new Error(`Download failed (${response.status})`);
        }
        const total = Number(response.headers.get('content-length')) || null;
        const chunks = [];
        let loaded = 0;
        if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                loaded += value.byteLength;
                opts.onProgress?.({ loaded, total });
            }
        } else {
            const blob = await response.blob();
            chunks.push(await blob.arrayBuffer());
            loaded = blob.size;
            opts.onProgress?.({ loaded, total: total ?? loaded });
        }
        const mime = guessMime(song, response);
        const audioBlob = new Blob(chunks, { type: mime });

        // Cover art, if the song has one — a 360px thumbnail, like the grid.
        let coverBlob = null;
        if (song.cover_path) {
            try {
                const coverRes = await fetch(
                    `/api/music/cover/${encodeURIComponent(song.cover_path)}?w=360`,
                    { credentials: 'same-origin' });
                if (coverRes.ok) coverBlob = await coverRes.blob();
            } catch (e) {
                Logger.warn('Offline download: cover could not be saved:', e);
            }
        }

        // Storage cap: refuse (or, when the user opted in, evict the
        // least-played downloads) rather than silently overflowing it.
        const { usedBytes } = await this.usage(userId);
        const overBy = usedBytes + audioBlob.size - OFFLINE_SOFT_CAP_BYTES;
        if (overBy > 0) {
            if (this.autoEvictEnabled()) {
                const records = await this.listSongs(userId);
                const candidates = selectEvictionCandidates(records, {
                    excludeIds: opts.excludeIds || [],
                    targetBytes: overBy,
                });
                if (candidates.length) {
                    await Promise.all(candidates.map((r) => this.removeSong(r.songId, { silent: true })));
                }
            }
            const after = await this.usage(userId);
            if (after.usedBytes + audioBlob.size > OFFLINE_SOFT_CAP_BYTES) {
                throw new Error('Offline storage is full');
            }
        }

        const record = mapSongToRecord(song, {
            audioBlob, mime, coverBlob, userId,
            sourcePlaylistIds: opts.sourcePlaylistIds || [],
        });
        const db = await this.open();
        const tx = db.transaction('songs', 'readwrite');
        tx.objectStore('songs').put(record);
        await idbTransactionDone(tx);
        this._downloadedIds.add(songId);
        this._emit('downloaded', { songId });
        return record;
    }

    /**
     * Download every song of a playlist, one after another, skipping the
     * ones that fail instead of aborting the whole playlist.
     * @param {{ id: number, name: string }} playlist
     * @param {Array<import('./music.js').SongModel>} songs
     */
    async downloadPlaylist(playlist, songs, opts = {}) {
        const playlistId = Number(playlist?.id);
        const userId = opts.userId ?? null;
        const total = songs.length;
        let downloaded = 0;
        let skipped = 0;
        const failed = [];
        const songIds = [];
        for (let i = 0; i < songs.length; i++) {
            const song = songs[i];
            opts.onProgress?.({ done: i, total, current: song });
            try {
                await this.downloadSong(song, {
                    userId,
                    sourcePlaylistIds: playlistId ? [playlistId] : [],
                    excludeIds: opts.excludeIds,
                });
                downloaded++;
            } catch (e) {
                Logger.warn(`Offline download: "${song?.title}" failed:`, e);
                failed.push(Number(song?.id));
                skipped++;
            }
            songIds.push(Number(song?.id));
        }
        opts.onProgress?.({ done: total, total, current: null });
        if (playlistId) {
            const db = await this.open();
            const tx = db.transaction('playlists', 'readwrite');
            tx.objectStore('playlists').put({
                playlistId,
                name: playlist?.name || '',
                songIds,
                downloadedAt: Date.now(),
                downloadedByUserId: userId,
            });
            await idbTransactionDone(tx);
        }
        this._emit('playlist-downloaded', { playlistId, downloaded, skipped });
        return { downloaded, skipped, failed, total };
    }

    /** Audio blob URL already handed out, if any (sync — for playback). */
    getAudioUrlSync(songId) {
        return this._audioUrls.get(Number(songId)) || null;
    }

    /** Blob URL for a downloaded song's audio (cached per song). */
    async getAudioUrl(songId) {
        const id = Number(songId);
        if (this._audioUrls.has(id)) return this._audioUrls.get(id);
        const record = await this.getRecord(id);
        if (!record?.audioBlob) return null;
        const url = URL.createObjectURL(record.audioBlob);
        this._audioUrls.set(id, url);
        return url;
    }

    /** Blob URL for a downloaded song's cover (cached per song). */
    async getCoverUrl(songId) {
        const id = Number(songId);
        if (this._coverUrls.has(id)) return this._coverUrls.get(id);
        const record = await this.getRecord(id);
        if (!record?.coverBlob) return null;
        const url = URL.createObjectURL(record.coverBlob);
        this._coverUrls.set(id, url);
        return url;
    }

    /** Cover blob URL already handed out, if any (sync — for rendering). */
    getCoverUrlSync(songId) {
        return this._coverUrls.get(Number(songId)) || null;
    }

    /** Mark a download as recently played (feeds LRU eviction). */
    async touchPlayed(songId) {
        const id = Number(songId);
        const record = await this.getRecord(id);
        if (!record) return;
        record.lastPlayedAt = Date.now();
        const db = await this.open();
        const tx = db.transaction('songs', 'readwrite');
        tx.objectStore('songs').put(record);
        await idbTransactionDone(tx).catch(() => { /* best effort */ });
    }

    async removeSong(songId, { silent = false } = {}) {
        const id = Number(songId);
        const db = await this.open();
        const tx = db.transaction('songs', 'readwrite');
        tx.objectStore('songs').delete(id);
        await idbTransactionDone(tx);
        this._downloadedIds.delete(id);
        this._revokeUrls(id);
        if (!silent) this._emit('removed', { songId: id });
    }

    /** Remove a downloaded playlist and any songs only it had downloaded. */
    async removePlaylist(playlistId) {
        const id = Number(playlistId);
        const db = await this.open();
        const playlist = await idbRequest(
            db.transaction('playlists', 'readonly').objectStore('playlists').get(id));
        const tx = db.transaction('playlists', 'readwrite');
        tx.objectStore('playlists').delete(id);
        await idbTransactionDone(tx);
        if (playlist?.songIds?.length) {
            const others = await this.listPlaylists();
            const stillReferenced = new Set();
            for (const other of others) {
                for (const songId of other.songIds || []) stillReferenced.add(Number(songId));
            }
            for (const songId of playlist.songIds) {
                if (!stillReferenced.has(Number(songId))) {
                    await this.removeSong(songId, { silent: true });
                }
            }
        }
        this._emit('playlist-removed', { playlistId: id });
    }

    /** Remove every download on this device (for this account, if given). */
    async clearAll(userId = null) {
        const records = await this.listSongs(userId);
        const db = await this.open();
        const tx = db.transaction(['songs', 'playlists'], 'readwrite');
        tx.objectStore('songs').clear();
        tx.objectStore('playlists').clear();
        await idbTransactionDone(tx);
        for (const record of records) {
            this._downloadedIds.delete(Number(record.songId));
            this._revokeUrls(record.songId);
        }
        this._emit('cleared', {});
    }

    /**
     * Drop downloads whose song left this account's library (or belonged to
     * another account). Runs on the next online library sync so stale access
     * never persists offline. Returns the removed song ids.
     * @param {Array<import('./music.js').SongModel>} librarySongs
     * @param {number} userId
     */
    async pruneStale(librarySongs, userId) {
        const librarySongIds = new Set((librarySongs || []).map((s) => Number(s.id)));
        const records = await this.listSongs();
        const removed = [];
        for (const record of records) {
            if (isStaleDownload(record, librarySongIds, userId)) {
                await this.removeSong(record.songId, { silent: true });
                removed.push(Number(record.songId));
            }
        }
        if (removed.length) this._emit('pruned', { songIds: removed });
        return removed;
    }

    autoEvictEnabled() {
        try {
            return localStorage.getItem(OFFLINE_AUTO_EVICT_KEY) === '1';
        } catch (e) {
            return false;
        }
    }

    setAutoEvictEnabled(enabled) {
        try {
            if (enabled) localStorage.setItem(OFFLINE_AUTO_EVICT_KEY, '1');
            else localStorage.removeItem(OFFLINE_AUTO_EVICT_KEY);
        } catch (e) { /* storage unavailable */ }
    }
}

const __singleton = new OfflineDownloads();

/** @returns {OfflineDownloads} */
export function useOfflineDownloads() {
    return __singleton;
}
