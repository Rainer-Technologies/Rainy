/**
 * Global Search Overlay (header search bar / `/` / `Shift+?` / `º` key).
 * Music-first frosted spotlight with two modes:
 *  - Library: quick-pick recent shelf + visual results for songs, albums,
 *    artists, and playlists simultaneously, plus recent search history.
 *  - Discover: YouTube Music search with inline preview & 1-click download.
 */
import { Logger } from '../helper/logger.js';
import { Utils } from './utils.js';
import { t } from '../i18n/index.js';
import { useMusicService } from '../services/music.js';

const MODE_LIBRARY = 'library';
const MODE_DISCOVER = 'discover';
const MODE_STORAGE_KEY = 'rainy.globalSearch.mode';
const HISTORY_STORAGE_KEY = 'rainy.globalSearch.history';
const MAX_HISTORY = 6;
const CLOSE_DURATION_MS = 190;

const SVG_PLAY = '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor" width="15" height="15" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const SVG_DOWNLOAD = '<svg data-icon="save-alt" viewBox="0 0 24 24" fill="currentColor" width="14" height="14" aria-hidden="true"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>';
const SVG_NOTE = '<svg data-icon="music-note" viewBox="0 0 24 24" fill="currentColor" width="18" height="18" aria-hidden="true"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>';
const SVG_PERSON = '<svg data-icon="person" viewBox="0 0 24 24" fill="currentColor" width="20" height="20" aria-hidden="true"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>';
const SVG_ALBUM = '<svg data-icon="album" viewBox="0 0 24 24" fill="currentColor" width="20" height="20" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 7.5 12 7.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5zm0-5.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1z"/></svg>';
const SVG_PLAYLIST = '<svg data-icon="library-music" viewBox="0 0 24 24" fill="currentColor" width="18" height="18" aria-hidden="true"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/></svg>';
const SVG_CLOSE = '<svg data-icon="close" viewBox="0 0 24 24" fill="currentColor" width="16" height="16" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';

function prefersReducedMotion() {
    return typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class GlobalSearch {
    constructor(app, player) {
        this.app = app;
        this.player = player;
        this.isOpen = false;
        this.results = { songs: [], artists: [], albums: [], playlists: [] };
        this.discoverResults = [];
        this.quickPicks = [];
        this.mode = this._loadMode();
        this.history = this._loadHistory();
        this.selectedIndex = -1;
        this._debounceTimer = null;
        this._closeTimer = null;
        this._searchSeq = 0;
        this._buildDOM();
        this._bindEvents();
        window.__globalSearch = this;
        this._applyModeUI();
        Logger.info('Global search overlay registered');
    }

    _loadMode() {
        try {
            const stored = localStorage.getItem(MODE_STORAGE_KEY);
            return stored === MODE_DISCOVER ? MODE_DISCOVER : MODE_LIBRARY;
        } catch (e) {
            return MODE_LIBRARY;
        }
    }

    _loadHistory() {
        try {
            const parsed = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
            return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()).slice(0, MAX_HISTORY) : [];
        } catch (e) {
            return [];
        }
    }

    _saveHistory(query) {
        const clean = (query || '').trim();
        if (clean.length < 2) return;
        this.history = [clean, ...this.history.filter((q) => q.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_HISTORY);
        try { localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(this.history)); } catch (e) { /* ignore */ }
    }

    _removeHistoryItem(query) {
        this.history = this.history.filter((q) => q !== query);
        try { localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(this.history)); } catch (e) { /* ignore */ }
        if (!this.input.value.trim()) this._renderHomeState();
    }

    _buildDOM() {
        const overlay = document.createElement('div');
        overlay.id = 'global-search-overlay';
        overlay.className = 'global-search-overlay hidden';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', t('Global search'));
        overlay.innerHTML = `
            <div class="gs-backdrop"></div>
            <div class="gs-panel">
                <div class="gs-input-row">
                    <svg data-icon="search" class="gs-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.5 4.5 0 0 1 9.5 14z"/></svg>
                    <input type="text" id="gs-input" class="gs-input" placeholder="${t('Search songs, artists, albums, playlists…')}" autocomplete="off" spellcheck="false" />
                    <button type="button" id="gs-clear" class="gs-clear-btn hidden" aria-label="${t('Clear')}">${SVG_CLOSE}</button>
                    <button type="button" id="gs-close" class="gs-esc-btn" aria-label="${t('Close')}">Esc</button>
                </div>
                <div class="gs-mode-bar">
                    <div class="gs-seg" role="tablist" aria-label="${t('Search mode')}">
                        <button type="button" class="gs-seg-btn active" data-mode="${MODE_LIBRARY}" role="tab" aria-selected="true">${t('Library')}</button>
                        <button type="button" class="gs-seg-btn" data-mode="${MODE_DISCOVER}" role="tab" aria-selected="false">${t('Discover')}</button>
                    </div>
                </div>
                <div id="gs-loading" class="gs-loading hidden">${t('Searching YouTube Music…')}</div>
                <div id="gs-results" class="gs-results"></div>
                <audio id="gs-preview-audio" class="hidden" preload="none"></audio>
            </div>
        `;
        document.body.appendChild(overlay);
        this.overlay = overlay;
        this.panel = overlay.querySelector('.gs-panel');
        this.input = overlay.querySelector('#gs-input');
        this.clearBtn = overlay.querySelector('#gs-clear');
        this.closeBtn = overlay.querySelector('#gs-close');
        this.resultsEl = overlay.querySelector('#gs-results');
        this.loadingEl = overlay.querySelector('#gs-loading');
        this.audio = overlay.querySelector('#gs-preview-audio');
    }

    _bindEvents() {
        this.overlay.querySelector('.gs-backdrop').addEventListener('click', () => this.close());
        this.closeBtn.addEventListener('click', () => this.close());
        this.clearBtn.addEventListener('click', () => {
            this.input.value = '';
            this._syncClearBtn();
            this._onInput();
            this.input.focus();
        });
        this.input.addEventListener('input', () => {
            this._syncClearBtn();
            this._onInput();
        });
        this.overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.close();
                return;
            }
            if ((e.key === '1' || e.key === '2') && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                this.setMode(e.key === '1' ? MODE_LIBRARY : MODE_DISCOVER);
                return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const items = this._navigableItems();
                if (items.length) {
                    e.preventDefault();
                    const delta = e.key === 'ArrowDown' ? 1 : -1;
                    const next = this.selectedIndex < 0
                        ? (delta > 0 ? 0 : items.length - 1)
                        : (this.selectedIndex + delta + items.length) % items.length;
                    this._setSelectedIndex(next);
                }
                return;
            }
            if (e.key === 'Enter') this._onEnter();
        });

        this.overlay.querySelectorAll('.gs-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => this.setMode(btn.dataset.mode));
        });

        this.audio.addEventListener('pause', () => this._resetPreviewIcons());
        this.audio.addEventListener('ended', () => this._resetPreviewIcons());
    }

    _syncClearBtn() {
        this.clearBtn?.classList.toggle('hidden', !this.input.value.length);
    }

    _navigableItems() {
        return Array.from(this.resultsEl.querySelectorAll('.gs-nav-item'));
    }

    _setSelectedIndex(idx) {
        const items = this._navigableItems();
        items.forEach((el, i) => el.classList.toggle('is-selected', i === idx));
        this.selectedIndex = idx;
        const active = items[idx];
        if (active) active.scrollIntoView({ block: 'nearest' });
    }

    _computeOriginTransform(originEl) {
        if (!originEl || !this.panel) return null;
        const from = originEl.getBoundingClientRect();
        const to = this.panel.getBoundingClientRect();
        if (!from.width || !to.width) return null;

        const fromCx = from.left + from.width / 2;
        const fromCy = from.top + from.height / 2;
        const toCx = to.left + to.width / 2;
        const toCy = to.top + Math.min(to.height, 64) / 2;

        const dx = Math.max(-340, Math.min(340, fromCx - toCx));
        const dy = Math.max(-160, Math.min(120, fromCy - toCy));
        const scale = Math.max(0.78, Math.min(0.95, from.width / to.width));
        return { dx, dy, scale };
    }

    toggle(opts) { this.isOpen ? this.close() : this.open(opts); }

    open({ originEl = null } = {}) {
        if (this.isOpen) return;
        if (this._closeTimer) {
            clearTimeout(this._closeTimer);
            this._closeTimer = null;
        }
        this.isOpen = true;
        this.selectedIndex = -1;

        const headerSearch = document.querySelector('.header-search');
        const resolvedOrigin = originEl || (headerSearch && headerSearch.offsetWidth > 0 ? headerSearch : null);
        headerSearch?.classList.add('is-open');

        this.overlay.classList.remove('hidden', 'is-closing', 'is-open');
        this.input.value = '';
        this._syncClearBtn();
        this._applyModeUI();
        this._renderHomeState();

        if (!prefersReducedMotion() && this.panel) {
            const origin = this._computeOriginTransform(resolvedOrigin);
            if (origin) {
                this.panel.style.setProperty('--gs-from-x', `${Math.round(origin.dx)}px`);
                this.panel.style.setProperty('--gs-from-y', `${Math.round(origin.dy)}px`);
                this.panel.style.setProperty('--gs-from-scale', String(origin.scale.toFixed(3)));
            } else {
                this.panel.style.setProperty('--gs-from-x', '0px');
                this.panel.style.setProperty('--gs-from-y', '-18px');
                this.panel.style.setProperty('--gs-from-scale', '0.96');
            }
            void this.overlay.offsetWidth;
            requestAnimationFrame(() => {
                if (this.isOpen) this.overlay.classList.add('is-open');
            });
        } else {
            this.overlay.classList.add('is-open');
        }

        setTimeout(() => this.input.focus(), 20);
    }

    close() {
        if (!this.isOpen && this.overlay.classList.contains('hidden')) return;
        this.isOpen = false;
        this.selectedIndex = -1;
        this._stopPreview();
        this.input.blur();

        document.querySelector('.header-search')?.classList.remove('is-open');

        if (prefersReducedMotion()) {
            this.overlay.classList.remove('is-open', 'is-closing');
            this.overlay.classList.add('hidden');
            return;
        }

        this.overlay.classList.remove('is-open');
        this.overlay.classList.add('is-closing');
        this._closeTimer = setTimeout(() => {
            this._closeTimer = null;
            if (!this.isOpen) {
                this.overlay.classList.remove('is-closing');
                this.overlay.classList.add('hidden');
            }
        }, CLOSE_DURATION_MS);
    }

    setMode(mode) {
        if (mode !== MODE_LIBRARY && mode !== MODE_DISCOVER) mode = MODE_LIBRARY;
        if (this.mode === mode) return;
        this.mode = mode;
        this.selectedIndex = -1;
        try { localStorage.setItem(MODE_STORAGE_KEY, mode); } catch (e) { /* ignore */ }
        this._stopPreview();
        this.input.value = '';
        this._syncClearBtn();
        clearTimeout(this._debounceTimer);
        this.loadingEl.classList.add('hidden');
        this._applyModeUI();
        this._renderHomeState();
        if (this.isOpen) setTimeout(() => this.input.focus(), 0);
    }

    _applyModeUI() {
        const discover = this.mode === MODE_DISCOVER;
        this.overlay.querySelectorAll('.gs-seg-btn').forEach(btn => {
            const active = btn.dataset.mode === this.mode;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', String(active));
        });
        this.input.placeholder = discover
            ? t('Search YouTube Music for songs…')
            : t('Search songs, artists, albums, playlists…');
        const headerInput = document.getElementById('search-input');
        if (headerInput) {
            headerInput.placeholder = discover ? t('Search YouTube to discover') : t('Search your library');
        }
    }

    _onInput() {
        const q = this.input.value.trim().toLowerCase();
        this.selectedIndex = -1;
        if (this.mode === MODE_DISCOVER) {
            this._debouncedDiscoverSearch(q);
            return;
        }
        if (!q) {
            this._renderHomeState();
            return;
        }
        this._search(q);
    }

    _onEnter() {
        if (document.activeElement !== this.input) return;
        if (this.mode === MODE_DISCOVER) {
            const q = this.input.value.trim();
            clearTimeout(this._debounceTimer);
            if (q) this._discoverSearch(q.toLowerCase());
            return;
        }
        const items = this._navigableItems();
        if (items.length) {
            const target = items[this.selectedIndex >= 0 ? this.selectedIndex : 0];
            if (target) {
                this._activateItem(target);
            }
        }
    }

    // --- Initial Quick-Start State (no dead empty box!) ---

    _libraryPool() {
        return (this.app.librarySongs && this.app.librarySongs.length)
            ? this.app.librarySongs
            : (this.app.songs || []);
    }

    _renderHomeState() {
        if (this.mode === MODE_DISCOVER) {
            this._renderEmpty('Search YouTube Music for songs to preview or download');
            return;
        }

        const pool = this._libraryPool();
        const recentSec = (this.app.librarySections || []).find((s) => s.id === 'recently-added');
        const picksSource = recentSec?.songs?.length ? recentSec.songs : pool;
        this.quickPicks = picksSource.slice(0, 4);

        if (!this.history.length && !this.quickPicks.length) {
            this._renderEmpty('Type to search across your library');
            return;
        }

        let html = '';

        if (this.history.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Recent searches')}</div><div class="gs-chips">`;
            this.history.forEach((q) => {
                html += `<div class="gs-chip" data-query="${Utils.escapeHtml(q)}">
                    <button type="button" class="gs-chip-text">${Utils.escapeHtml(q)}</button>
                    <button type="button" class="gs-chip-remove" aria-label="${t('Remove')}">${SVG_CLOSE}</button>
                </div>`;
            });
            html += `</div></div>`;
        }

        if (this.quickPicks.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Recently Added')}</div><div class="gs-song-list">`;
            this.quickPicks.forEach((s, i) => {
                const cover = s.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(s.cover_path)}" alt="" loading="lazy">`
                    : `<div class="gs-no-cover">${SVG_NOTE}</div>`;
                html += `<div class="gs-item gs-nav-item" role="button" tabindex="0" data-type="quick" data-index="${i}">
                    <div class="gs-item-cover">${cover}<span class="gs-cover-play">${SVG_PLAY}</span></div>
                    <div class="gs-item-text">
                        <div class="gs-item-title">${Utils.escapeHtml(s.title)}</div>
                        <div class="gs-item-sub">${Utils.escapeHtml(s.artist || '')}</div>
                    </div>
                    <span class="gs-item-meta">${Utils.escapeHtml(Utils.formatDuration(s.duration))}</span>
                </div>`;
            });
            html += `</div></div>`;
        }

        this.resultsEl.innerHTML = html;

        this.resultsEl.querySelectorAll('.gs-chip').forEach((chip) => {
            const q = chip.dataset.query;
            chip.querySelector('.gs-chip-text')?.addEventListener('click', () => {
                this.input.value = q;
                this._syncClearBtn();
                this._search(q.toLowerCase());
                this.input.focus();
            });
            chip.querySelector('.gs-chip-remove')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this._removeHistoryItem(q);
            });
        });

        this._bindNavItems();
    }

    // --- Library Search ---

    _search(q) {
        const app = this.app;
        const pool = this._libraryPool();
        const songs = pool.filter(s =>
            (s.title || '').toLowerCase().includes(q) ||
            (s.artist || '').toLowerCase().includes(q) ||
            (s.album || '').toLowerCase().includes(q)
        ).slice(0, 7);

        const artistMap = new Map();
        const albumMap = new Map();
        pool.forEach(s => {
            if (s.artist) {
                Utils.splitArtists(s.artist).forEach(artist => {
                    const key = artist.toLowerCase();
                    if (key.includes(q) && !artistMap.has(key)) {
                        artistMap.set(key, { name: artist, cover_path: s.cover_path || '' });
                    }
                });
            }
            if ((s.album || '').toLowerCase().includes(q) && s.album && s.album !== 'Unknown Album') {
                const aKey = s.album.toLowerCase();
                if (!albumMap.has(aKey)) {
                    albumMap.set(aKey, { name: s.album, artist: s.artist || '', cover_path: s.cover_path || '' });
                } else if (!albumMap.get(aKey).cover_path && s.cover_path) {
                    albumMap.get(aKey).cover_path = s.cover_path;
                }
            }
        });
        const artists = [...artistMap.values()].slice(0, 5);
        const albums = [...albumMap.values()].slice(0, 5);
        const playlists = (app.playlists || []).filter(p =>
            (p.name || '').toLowerCase().includes(q)
        ).slice(0, 4);

        this.results = { songs, artists, albums, playlists };
        this._render();
    }

    _renderEmpty(msg) {
        this.resultsEl.innerHTML = `<div class="gs-empty">${Utils.escapeHtml(t(msg))}</div>`;
    }

    _render() {
        const { songs, artists, albums, playlists } = this.results;
        if (!songs.length && !artists.length && !albums.length && !playlists.length) {
            this._renderEmpty('No results found');
            return;
        }

        let html = '';

        if (songs.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Songs')}</div><div class="gs-song-list">`;
            songs.forEach((s, i) => {
                const cover = s.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(s.cover_path)}" alt="" loading="lazy">`
                    : `<div class="gs-no-cover">${SVG_NOTE}</div>`;
                const subParts = [s.artist, s.album && s.album !== 'Unknown Album' ? s.album : ''].filter(Boolean);
                html += `<div class="gs-item gs-nav-item" role="button" tabindex="0" data-type="song" data-index="${i}">
                    <div class="gs-item-cover">${cover}<span class="gs-cover-play">${SVG_PLAY}</span></div>
                    <div class="gs-item-text">
                        <div class="gs-item-title">${Utils.escapeHtml(s.title)}</div>
                        <div class="gs-item-sub">${Utils.escapeHtml(subParts.join(' · '))}</div>
                    </div>
                    <span class="gs-item-meta">${Utils.escapeHtml(Utils.formatDuration(s.duration))}</span>
                </div>`;
            });
            html += `</div></div>`;
        }

        if (artists.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Artists')}</div><div class="gs-song-list">`;
            artists.forEach((a, i) => {
                const cover = a.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(a.cover_path)}" alt="" loading="lazy">`
                    : `<div class="gs-no-cover">${SVG_PERSON}</div>`;
                html += `<div class="gs-item gs-nav-item" role="button" tabindex="0" data-type="artist" data-index="${i}">
                    <div class="gs-item-cover is-round">${cover}</div>
                    <div class="gs-item-text">
                        <div class="gs-item-title">${Utils.escapeHtml(a.name)}</div>
                    </div>
                    <span class="gs-item-meta">${t('Artist')}</span>
                </div>`;
            });
            html += `</div></div>`;
        }

        if (albums.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Albums')}</div><div class="gs-song-list">`;
            albums.forEach((a, i) => {
                const cover = a.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(a.cover_path)}" alt="" loading="lazy">`
                    : `<div class="gs-no-cover">${SVG_ALBUM}</div>`;
                html += `<div class="gs-item gs-nav-item" role="button" tabindex="0" data-type="album" data-index="${i}">
                    <div class="gs-item-cover">${cover}</div>
                    <div class="gs-item-text">
                        <div class="gs-item-title">${Utils.escapeHtml(a.name)}</div>
                        ${a.artist ? `<div class="gs-item-sub">${Utils.escapeHtml(a.artist)}</div>` : ''}
                    </div>
                    <span class="gs-item-meta">${t('Album')}</span>
                </div>`;
            });
            html += `</div></div>`;
        }

        if (playlists.length) {
            html += `<div class="gs-group"><div class="gs-group-title">${t('Playlists')}</div><div class="gs-song-list">`;
            playlists.forEach((p, i) => {
                const cover = p.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(p.cover_path)}" alt="" loading="lazy">`
                    : `<div class="gs-no-cover">${SVG_PLAYLIST}</div>`;
                html += `<div class="gs-item gs-nav-item" role="button" tabindex="0" data-type="playlist" data-index="${i}">
                    <div class="gs-item-cover">${cover}</div>
                    <div class="gs-item-text"><div class="gs-item-title">${Utils.escapeHtml(p.name)}</div></div>
                    <span class="gs-item-meta">${t('Playlist')}</span>
                </div>`;
            });
            html += `</div></div>`;
        }

        this.resultsEl.innerHTML = html;
        this._bindNavItems(true);
    }

    _bindNavItems(selectFirst = false) {
        const navItems = this._navigableItems();
        navItems.forEach((el, navIdx) => {
            el.addEventListener('mouseenter', () => this._setSelectedIndex(navIdx));
            el.addEventListener('click', () => this._activateItem(el));
            el.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this._activateItem(el);
                }
            });
        });
        if (selectFirst && navItems.length) {
            this._setSelectedIndex(0);
        }
    }

    async _activateItem(el) {
        const type = el.dataset.type;
        const index = parseInt(el.dataset.index);
        if (type === 'quick') {
            const song = this.quickPicks[index];
            const pool = this._libraryPool();
            if (song && this.player) {
                const idx = pool.findIndex((s) => s.id === song.id);
                if (idx >= 0) this.player.playSong(idx, pool, { type: 'library', id: null });
            }
            this.close();
            return;
        }
        this._saveHistory(this.input.value);
        await this._onSelect(type, index);
    }

    async _onSelect(type, index) {
        const app = this.app;
        if (type === 'song') {
            const song = this.results.songs[index];
            const pool = this._libraryPool();
            if (song && this.player) {
                const idx = pool.findIndex(s => s.id === song.id);
                if (idx >= 0) this.player.playSong(idx, pool, { type: 'library', id: null });
            }
        } else if (type === 'artist') {
            const artist = this.results.artists[index];
            if (artist && app.switchToArtistsView) app.switchToArtistsView(artist.name);
        } else if (type === 'album') {
            const album = this.results.albums[index];
            if (album && window.newViews?.openAlbumFromSearch) {
                await window.newViews.openAlbumFromSearch(album.name);
            }
        } else if (type === 'playlist') {
            const pl = this.results.playlists[index];
            if (pl && app.openPlaylist) app.openPlaylist(pl.id);
        }
        this.close();
    }

    // --- Discover mode (quick preview / download) ---

    _debouncedDiscoverSearch(q) {
        clearTimeout(this._debounceTimer);
        if (!q) {
            this.discoverResults = [];
            this._renderHomeState();
            return;
        }
        this._debounceTimer = setTimeout(() => this._discoverSearch(q), 300);
    }

    async _discoverSearch(q) {
        const seq = ++this._searchSeq;
        this.resultsEl.innerHTML = '';
        this.loadingEl.classList.remove('hidden');
        try {
            const data = await useMusicService().discover.search(q);
            if (seq !== this._searchSeq) return;
            this.loadingEl.classList.add('hidden');
            if (data.error) {
                Logger.error(data.error);
                this._renderEmpty('Search failed — try again in a moment');
                return;
            }
            const results = data.value || [];
            this.discoverResults = results;
            this._renderDiscoverResults(results);
        } catch (e) {
            if (seq !== this._searchSeq) return;
            this.loadingEl.classList.add('hidden');
            Logger.error(e);
            this._renderEmpty('Search failed — try again in a moment');
        }
    }

    _renderDiscoverResults(songs) {
        if (!songs.length) {
            this._renderEmpty('No songs found — try a different title or artist');
            return;
        }
        const app = this.app;
        const matches = new Map();

        let html = `<div class="gs-group"><div class="gs-group-title">${t('Discover — YouTube Music')}</div><div class="gs-song-list">`;
        songs.forEach((s, i) => {
            const match = app.isSongInLibrary ? app.isSongInLibrary(s) : null;
            matches.set(i, match);
            const inLib = match !== null;
            const cover = s.cover_url
                ? `<img src="${Utils.escapeHtml(s.cover_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
                : `<div class="gs-no-cover">${SVG_NOTE}</div>`;
            const sub = Utils.escapeHtml(s.artist)
                + (s.duration_text ? ` · ${Utils.escapeHtml(s.duration_text)}` : '');

            html += `
                <div class="gs-item gs-discover-item${inLib ? ' in-library' : ''}" data-index="${i}">
                    <div class="gs-item-cover">${cover}</div>
                    <div class="gs-item-text">
                        <div class="gs-item-title">${Utils.escapeHtml(s.title)}</div>
                        <div class="gs-item-sub">${sub}</div>
                    </div>
                    <div class="gs-discover-actions">
                        <button type="button" class="gs-act-btn gs-act-preview" data-action="preview" data-index="${i}"
                            data-play-label="${inLib ? t('Play') : t('Preview')}">${SVG_PLAY}<span>${inLib ? t('Play') : t('Preview')}</span></button>
                        <button type="button" class="gs-act-btn gs-act-download" data-action="download" data-index="${i}"
                            ${inLib ? 'disabled' : ''}>${SVG_DOWNLOAD}<span>${inLib ? t('In Library') : t('Download')}</span></button>
                    </div>
                </div>`;
        });
        html += '</div></div>';

        this.resultsEl.innerHTML = html;

        this.resultsEl.querySelectorAll('.gs-discover-item img').forEach(img => {
            img.onerror = () => {
                img.onerror = null;
                const d = document.createElement('div');
                d.className = 'gs-no-cover';
                d.innerHTML = SVG_NOTE;
                img.replaceWith(d);
            };
        });

        this.resultsEl.querySelectorAll('.gs-act-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const song = this.discoverResults[parseInt(btn.dataset.index)];
                if (!song) return;
                if (btn.dataset.action === 'preview') {
                    this._togglePreview(song, btn, matches.get(parseInt(btn.dataset.index)));
                } else {
                    this._downloadSong(song, btn);
                }
            });
        });
    }

    _togglePreview(song, btn, libraryMatch) {
        if (libraryMatch) {
            this._stopPreview();
            const player = window.player;
            if (player && player.audio && !player.audio.paused) {
                player.audio.pause();
                player.updatePlayButton();
            }
            if (player) player.playSong(0, [libraryMatch], { type: 'library', id: 'library' });
            return;
        }

        const audio = this.audio;
        if (!audio.paused && audio.dataset.videoId === song.videoId) {
            audio.pause();
            return;
        }

        const player = window.player;
        if (player && player.audio && !player.audio.paused) {
            player.audio.pause();
            player.updatePlayButton();
        }

        this._resetPreviewIcons();
        audio.src = `/api/music/discover/preview/${encodeURIComponent(song.videoId)}`;
        audio.dataset.videoId = song.videoId;
        btn.querySelector('span').textContent = t('Pause');
        audio.play().catch(err => {
            Logger.error(err);
            this._resetPreviewIcons();
        });
    }

    _downloadSong(song, btn) {
        if (!this.app.downloadDiscoverSong) return;
        this.app.downloadDiscoverSong(song, btn);
    }

    _stopPreview() {
        if (this.audio) {
            this.audio.pause();
            this.audio.src = '';
            delete this.audio.dataset.videoId;
        }
        this._resetPreviewIcons();
    }

    _resetPreviewIcons() {
        this.resultsEl.querySelectorAll('.gs-act-preview').forEach(btn => {
            btn.querySelector('span').textContent = btn.dataset.playLabel || t('Preview');
        });
    }
}
