/**
 * New Views Module — Albums, Recently Played, Mixes
 * Handles rendering and interaction for the three new library views.
 */
import { Logger } from '../helper/logger.js';
import { Utils } from './utils.js';
import { useContext } from '../helper/context.js';
import { useAlbumService } from '../services/album.js';
import { usePlaybackService } from '../services/playback.js';
import { MixesView } from './mixes.js';
import { getLanguage, t } from '../i18n/index.js';

const ALBUM_ICONS = {
    album: '<svg data-icon="album" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 7.5 12 7.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5zm0-5.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1z"/></svg>',
    musicNote: '<svg data-icon="music-note" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>',
    play: '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    shuffle: '<svg data-icon="shuffle" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>',
    queue: '<svg data-icon="queue-music" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>',
    moreVert: '<svg data-icon="more-vert" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>',
    gridView: '<svg data-icon="grid-view" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h8v8H3V3zm0 10h8v8H3v-8zm10-10h8v8h-8V3zm0 10h8v8h-8v-8z"/></svg>',
    listView: '<svg data-icon="list-view" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>',
};

const ALBUM_TINT_CACHE_MAX = 64;
const albumTintCache = new Map();

/** Sample a saturation-weighted accent tint from album artwork. */
function sampleAlbumTint(src) {
    if (!src) return Promise.resolve(null);
    if (albumTintCache.has(src)) {
        const cached = albumTintCache.get(src);
        albumTintCache.delete(src);
        albumTintCache.set(src, cached);
        return cached;
    }
    const promise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            try {
                const size = 24;
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = size;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, size, size);
                const { data } = ctx.getImageData(0, 0, size, size);
                let r = 0, g = 0, b = 0, total = 0;
                for (let i = 0; i < data.length; i += 4) {
                    const max = Math.max(data[i], data[i + 1], data[i + 2]);
                    const min = Math.min(data[i], data[i + 1], data[i + 2]);
                    const w = 0.1 + (max - min) / 255;
                    r += data[i] * w;
                    g += data[i + 1] * w;
                    b += data[i + 2] * w;
                    total += w;
                }
                resolve(total ? `rgb(${Math.round(r / total)} ${Math.round(g / total)} ${Math.round(b / total)})` : null);
            } catch {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = src;
    }).then((result) => {
        if (result === null && albumTintCache.get(src) === promise) {
            albumTintCache.delete(src);
        }
        return result;
    });
    if (albumTintCache.size >= ALBUM_TINT_CACHE_MAX) {
        const oldestKey = albumTintCache.keys().next().value;
        albumTintCache.delete(oldestKey);
    }
    albumTintCache.set(src, promise);
    return promise;
}

export class NewViews {
    constructor(app, player) {
        this.app = app;
        this.player = player;
        this.currentView = null;
        this.albumsCache = [];
        this.recentCache = [];
        this.topCache = [];
        this.statsCache = null;
        this._albumRequestToken = 0;
        this._activeAlbum = null;
        this._activeAlbumSongs = [];
        this._activeAlbumName = '';
        this.albumViewMode = localStorage.getItem('rainy_album_view_mode') === 'list' ? 'list' : 'grid';
        this.mixes = new MixesView(app, player);
        this.init();
    }

    resetCache() {
        this.currentView = null;
        this.albumsCache = [];
        this.recentCache = [];
        this.topCache = [];
        this.statsCache = null;
        this._albumRequestToken++;
        this._activeAlbum = null;
        this._activeAlbumSongs = [];
        this._activeAlbumName = '';
        albumTintCache.clear();
        this.mixes?.resetSession?.();
    }

    init() {
        // Albums
        document.getElementById('nav-albums')?.addEventListener('click', (e) => {
            if (!this.app.shouldHandleInternalClick(e)) return;
            e.preventDefault();
            this.switchToAlbums();
        });
        document.getElementById('albums-search-input')?.addEventListener('input', (e) => {
            this.filterAlbums(e.target.value);
        });
        document.getElementById('albums-sort-select')?.addEventListener('change', (e) => {
            this.sortAlbums(e.target.value);
        });
        document.getElementById('album-back-btn')?.addEventListener('click', () => {
            this.showAlbumGrid();
        });
        document.getElementById('album-detail-tracks')?.addEventListener('contextmenu', (e) => {
            const item = e.target.closest('.song-card, .album-track-row');
            if (!item || e.target.closest('.song-menu-btn')) return;
            const idx = parseInt(item.dataset.index, 10);
            const song = this._activeAlbumSongs[idx];
            if (!song) return;
            e.preventDefault();
            this._openSongMenu(e, song);
        });
        window.addEventListener('rainy:now-playing', (event) => {
            if (event.detail?.player === this.player) this._markAlbumPlaying();
        });

        // Recently Played
        document.getElementById('nav-recent')?.addEventListener('click', (e) => {
            if (!this.app.shouldHandleInternalClick(e)) return;
            e.preventDefault();
            this.switchToRecent();
        });
        document.querySelectorAll('.recent-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.recent-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                this.loadRecentTab(tab.dataset.tab);
            });
        });
        document.getElementById('clear-history-btn')?.addEventListener('click', () => {
            this.clearHistory();
        });

        // A play was just saved (this device) — keep an open history view
        // current instead of showing the list from before it was opened.
        window.addEventListener('rainy:plays-recorded', () => {
            if (this.currentView !== 'recent') return;
            const active = document.querySelector('.recent-tab.active')?.dataset.tab;
            if (active) this.loadRecentTab(active);
        });

        // Smart Mix
        document.getElementById('nav-smartmix')?.addEventListener('click', (e) => {
            if (!this.app.shouldHandleInternalClick(e)) return;
            e.preventDefault();
            this.switchToSmartMix();
        });

        Logger.info('New views module initialized');
    }

    // --- View Switching ---

    hideAllViews() {
        ['albums-view', 'recent-view', 'smartmix-view', 'discover-view', 'artists-view', 'friends-view', 'insights-view'].forEach(id => {
            document.getElementById(id)?.classList.add('hidden');
        });
        document.getElementById('songs-grid')?.classList.add('hidden');
        document.getElementById('songs-list')?.classList.add('hidden');
        document.getElementById('empty-state')?.classList.add('hidden');
        document.getElementById('loading-container')?.classList.add('hidden');
        // Hide dashboard chrome so it doesn't bleed through
        document.querySelector('.section-header')?.classList.add('hidden');
        document.getElementById('library-stats')?.classList.add('hidden');
        document.querySelector('.view-toggle')?.classList.add('hidden');
    }

    /**
     * Hide only the new-feature views. Called by app.js when switching back
     * to Library / Discover / Artists so the new views don't linger.
     */
    hideNewViews() {
        ['albums-view', 'recent-view', 'smartmix-view', 'friends-view', 'insights-view'].forEach(id => {
            document.getElementById(id)?.classList.add('hidden');
        });
    }

    updateNav(activeId) {
        document.querySelectorAll('.app-sidebar .nav-item').forEach(el => el.classList.remove('active'));
        document.getElementById(activeId)?.classList.add('active');
    }

    // --- Albums View ---

    async switchToAlbums({ updateUrl = true } = {}) {
        if (updateUrl) {
            return this.app.navigateTo('/albums');
        }

        this.currentView = 'albums';
        useContext().set('current-view-type', 'albums');
        this.hideAllViews();
        document.getElementById('albums-view').classList.remove('hidden');
        this.updateNav('nav-albums');
        document.querySelector('.section-title').textContent = t('Albums');
        document.getElementById('library-subtitle').textContent = t('Browse your music by album');
        document.querySelector('.view-toggle')?.classList.add('hidden');
        document.getElementById('library-stats')?.classList.add('hidden');
        document.getElementById('playlist-menu-container')?.classList.add('hidden');
        this.showAlbumGrid({ updateUrl: false });
        await this.loadAlbums();
    }

    async openAlbumFromSearch(albumName) {
        if (!albumName) return;
        const match = (this.app.songs || []).find(song => song.album === albumName);
        const artistName = match?.artist || '';
        const params = new URLSearchParams();
        if (artistName) params.set('artist', artistName);
        const suffix = params.toString() ? `?${params.toString()}` : '';
        return this.app.navigateTo(`/albums/${encodeURIComponent(albumName)}${suffix}`);
    }

    async loadAlbums(search = '', sort = 'name') {
        try {
            const res = await useAlbumService().getAll(search, sort);
            if (res.error) {
                Logger.error('Failed to load albums:', res.error);
                return;
            }
            this.albumsCache = res.value.albums || [];
            this.renderAlbums(this.albumsCache);
        } catch (e) {
            Logger.error('Album load error:', e);
        }
    }

    renderAlbums(albums) {
        const grid = document.getElementById('albums-grid-list');
        if (!albums.length) {
            grid.innerHTML = `<div class="empty-state"><h3>${t('No Albums Found')}</h3><p>${t('Try a different search or add more music.')}</p></div>`;
            return;
        }
        grid.innerHTML = albums.map(album => `
            <div class="album-card" data-album="${Utils.escapeHtml(album.album)}" data-artist="${Utils.escapeHtml(album.artist)}">
                <div class="album-card-cover">
                    ${album.cover_path
                        ? `<img src="/api/music/cover/${encodeURIComponent(album.cover_path)}" alt="${Utils.escapeHtml(album.album)}" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                        : `<div class="album-no-cover">${ALBUM_ICONS.album}</div>`}
                </div>
                <div class="album-card-info">
                    <div class="album-card-title">${Utils.escapeHtml(album.album)}</div>
                    <div class="album-card-artist">${Utils.escapeHtml(album.artist)}</div>
                    <div class="album-card-meta">${t('{count} songs', { count: album.song_count })} · ${Utils.formatHumanDuration(album.total_duration)}</div>
                </div>
            </div>
        `).join('');

        grid.querySelectorAll('.album-card').forEach(card => {
            card.addEventListener('click', () => {
                this.openAlbumDetail(card.dataset.album, card.dataset.artist);
            });
        });
    }

    filterAlbums(query) {
        const q = query.toLowerCase().trim();
        if (!q) {
            this.renderAlbums(this.albumsCache);
            return;
        }
        const filtered = this.albumsCache.filter(a =>
            a.album.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)
        );
        this.renderAlbums(filtered);
    }

    sortAlbums(sortBy) {
        const sorted = [...this.albumsCache];
        switch (sortBy) {
            case 'name': sorted.sort((a, b) => a.album.localeCompare(b.album)); break;
            case 'artist': sorted.sort((a, b) => a.artist.localeCompare(b.artist) || a.album.localeCompare(b.album)); break;
            case 'year': sorted.sort((a, b) => (b.year || 0) - (a.year || 0)); break;
            case 'recent': break; // Already sorted by backend
        }
        this.renderAlbums(sorted);
    }

    showAlbumGrid({ updateUrl = true } = {}) {
        if (updateUrl) {
            return this.app.navigateTo('/albums');
        }

        this._albumRequestToken += 1;
        this._activeAlbum = null;
        this._activeAlbumSongs = [];
        this._activeAlbumName = '';
        document.getElementById('albums-header-bar')?.classList.remove('hidden');
        document.getElementById('albums-grid-list')?.classList.remove('hidden');
        document.getElementById('album-detail-view')?.classList.add('hidden');
    }

    _artistLinks(rawArtist) {
        return Utils.splitArtists(rawArtist || 'Unknown Artist')
            .map(name => `<span class="song-artist-link" data-artist="${Utils.escapeHtml(name)}">${Utils.escapeHtml(name)}</span>`)
            .join(', ');
    }

    _resolveAlbumCover(album, songs) {
        const overrides = this.app?.coverOverride || {};
        const versions = this.app?.coverVersion || {};
        for (const song of songs || []) {
            const overridePath = overrides[song.id];
            if (overridePath) {
                const bust = versions[song.id] ? `?t=${versions[song.id]}` : '';
                return `/api/music/cover/${encodeURIComponent(overridePath)}${bust}`;
            }
        }
        const fallbackPath = album?.cover_path || songs?.find(s => s.cover_path)?.cover_path;
        if (!fallbackPath) return '';
        const matchingSong = (songs || []).find(s => s.cover_path === fallbackPath && versions[s.id]);
        const bust = matchingSong ? `?t=${versions[matchingSong.id]}` : '';
        return `/api/music/cover/${encodeURIComponent(fallbackPath)}${bust}`;
    }

    _resolveSongCover(song, albumCoverPath = '') {
        const overrides = this.app?.coverOverride || {};
        const versions = this.app?.coverVersion || {};
        const path = overrides[song.id] || song.cover_path || albumCoverPath;
        if (!path) return '';
        const bust = versions[song.id] ? `?t=${versions[song.id]}` : '';
        return `/api/music/cover/${encodeURIComponent(path)}${bust}`;
    }

    _openSongMenu(event, song) {
        if (!song || !this.app?.showContextMenu) return;
        const full = (this.app.librarySongs || []).find(s => String(s.id) === String(song.id));
        const target = full || song;
        this.app.showContextMenu(event, {
            songId: target.id,
            songTitle: target.title,
            songArtist: target.artist,
            songAlbum: target.album || this._activeAlbumName || '',
            songDuration: target.duration || 0,
            songCover: (target.cover_path || target.cover || '').replace(/\\/g, '/') || null,
            songGenre: target.genre || null,
        });
    }

    _playAlbum(songs, albumName, { index = 0, shuffle = false } = {}) {
        if (!songs?.length) return;
        const queue = [...songs];
        if (shuffle) {
            for (let i = queue.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [queue[i], queue[j]] = [queue[j], queue[i]];
            }
            index = 0;
        }
        this.player.playSong(index, queue, { type: 'album', id: albumName });
    }

    _markAlbumPlaying() {
        const container = document.getElementById('album-detail-tracks');
        if (!container) return;
        const currentId = this.player?.currentSong?.id;
        container.querySelectorAll('.song-card, .album-track-row').forEach(item => {
            const isPlaying = currentId != null && String(item.dataset.songId) === String(currentId);
            item.classList.toggle('playing', isPlaying);
            item.setAttribute('aria-current', isPlaying ? 'true' : 'false');
        });
    }

    _setAlbumViewMode(mode) {
        this.albumViewMode = mode === 'list' ? 'list' : 'grid';
        try {
            localStorage.setItem('rainy_album_view_mode', this.albumViewMode);
        } catch { /* ignore storage errors */ }
        if (this._activeAlbum) {
            this._renderAlbumTracks(this._activeAlbum, this._activeAlbumSongs);
        }
    }

    _renderAlbumTracks(album, songs) {
        const tracks = document.getElementById('album-detail-tracks');
        if (!tracks) return;
        if (!songs.length) {
            tracks.innerHTML = `<div class="empty-state"><h3>${t('No Music Found')}</h3></div>`;
            return;
        }

        const isGrid = this.albumViewMode !== 'list';
        const sectionBarHtml = `
            <div class="album-songs-header">
                <h2 class="section-heading">${t('Songs')}</h2>
                <div class="view-toggle">
                    <button class="view-toggle-btn${isGrid ? ' active' : ''}" id="album-grid-view-btn" type="button"
                        title="${Utils.escapeHtml(t('Grid View'))}" aria-label="${Utils.escapeHtml(t('Grid view'))}" aria-pressed="${isGrid}">
                        ${ALBUM_ICONS.gridView}
                    </button>
                    <button class="view-toggle-btn${!isGrid ? ' active' : ''}" id="album-list-view-btn" type="button"
                        title="${Utils.escapeHtml(t('List View'))}" aria-label="${Utils.escapeHtml(t('List view'))}" aria-pressed="${!isGrid}">
                        ${ALBUM_ICONS.listView}
                    </button>
                </div>
            </div>
        `;

        if (isGrid) {
            const cardsHtml = songs.map((song, idx) => {
                const coverSrc = this._resolveSongCover(song, album.cover_path);
                const coverHtml = coverSrc
                    ? `<img src="${coverSrc}" alt="${Utils.escapeHtml(song.title)}" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                    : ALBUM_ICONS.musicNote;
                return `
                    <div class="song-card fade-in" role="button" tabindex="0"
                        aria-label="${Utils.escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}"
                        data-song-id="${song.id}" data-id="${song.id}" data-index="${idx}">
                        <button class="song-menu-btn" type="button"
                            aria-label="${Utils.escapeHtml(t('More actions for {title}', { title: song.title }))}"
                            data-index="${idx}">
                            ${ALBUM_ICONS.moreVert}
                        </button>
                        <div class="song-artwork">
                            ${coverHtml}
                            <div class="song-artwork-overlay">
                                <div class="play-btn-overlay">${ALBUM_ICONS.play}</div>
                            </div>
                        </div>
                        <div class="song-info">
                            <div class="song-title">${Utils.escapeHtml(song.title)}</div>
                            <div class="song-artist">${this._artistLinks(song.artist)}</div>
                            <div class="song-duration">${Utils.formatDuration(song.duration)}</div>
                        </div>
                    </div>
                `;
            }).join('');

            tracks.innerHTML = `${sectionBarHtml}<div class="album-songs-grid">${cardsHtml}</div>`;
        } else {
            const headerHtml = `
                <div class="album-tracks-header" aria-hidden="true">
                    <span class="album-tracks-col-num">#</span>
                    <span>${t('Title')}</span>
                    <span class="album-tracks-col-duration">${t('Duration')}</span>
                </div>
            `;
            const rowsHtml = songs.map((song, idx) => `
                <div class="album-track-row" role="button" tabindex="0"
                    aria-label="${Utils.escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}"
                    data-song-id="${song.id}" data-id="${song.id}" data-index="${idx}">
                    <div class="album-track-num">
                        <span class="album-track-index">${idx + 1}</span>
                        <span class="album-track-play" aria-hidden="true">${ALBUM_ICONS.play}</span>
                        <span class="album-track-eq" aria-hidden="true"><span></span><span></span><span></span></span>
                    </div>
                    <div class="album-track-info">
                        <div class="album-track-title">${Utils.escapeHtml(song.title)}</div>
                        <div class="album-track-artist">${this._artistLinks(song.artist)}</div>
                    </div>
                    <div class="album-track-duration">${Utils.formatDuration(song.duration)}</div>
                    <button class="song-menu-btn" type="button"
                        aria-label="${Utils.escapeHtml(t('More actions for {title}', { title: song.title }))}"
                        data-index="${idx}">
                        ${ALBUM_ICONS.moreVert}
                    </button>
                </div>
            `).join('');

            tracks.innerHTML = `${sectionBarHtml}${headerHtml}<div class="album-tracks-list">${rowsHtml}</div>`;
        }

        tracks.querySelector('#album-grid-view-btn')?.addEventListener('click', () => this._setAlbumViewMode('grid'));
        tracks.querySelector('#album-list-view-btn')?.addEventListener('click', () => this._setAlbumViewMode('list'));

        tracks.querySelectorAll('.song-card, .album-track-row').forEach(item => {
            const playItem = () => {
                const idx = parseInt(item.dataset.index, 10);
                this._playAlbum(songs, album.album, { index: idx });
            };
            item.addEventListener('click', (e) => {
                if (e.target.closest('.song-menu-btn') || e.target.closest('.song-artist-link')) return;
                playItem();
            });
            item.addEventListener('keydown', (e) => {
                if (e.target === item && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    playItem();
                }
            });
        });

        tracks.querySelectorAll('.song-menu-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const idx = parseInt(btn.dataset.index, 10);
                this._openSongMenu(e, songs[idx]);
            });
        });

        this._markAlbumPlaying();
    }

    async openAlbumDetail(albumName, artistName, { updateUrl = true } = {}) {
        if (updateUrl) {
            const params = new URLSearchParams();
            if (artistName) params.set('artist', artistName);
            const suffix = params.toString() ? `?${params.toString()}` : '';
            return this.app.navigateTo(`/albums/${encodeURIComponent(albumName)}${suffix}`);
        }

        const token = ++this._albumRequestToken;
        document.getElementById('albums-header-bar')?.classList.add('hidden');
        document.getElementById('albums-grid-list')?.classList.add('hidden');
        document.getElementById('album-detail-view')?.classList.remove('hidden');

        const main = document.getElementById('app-main');
        if (main) main.scrollTop = 0;

        try {
            const res = await useAlbumService().getDetail(albumName, artistName);
            if (token !== this._albumRequestToken) return;
            if (res.error) {
                Logger.error('Failed to load album detail:', res.error);
                return;
            }
            const { album, songs } = res.value;
            this._activeAlbum = album;
            this._activeAlbumSongs = songs || [];
            this._activeAlbumName = album.album || albumName;

            const hero = document.getElementById('album-detail-hero');
            hero.style.removeProperty('--album-tint');

            const coverSrc = this._resolveAlbumCover(album, songs);
            const primaryGenre = songs.find(s => s.genre && s.genre.trim())?.genre?.trim() || '';
            const metaParts = [
                album.year ? String(album.year) : '',
                primaryGenre,
                t('{count} songs', { count: album.song_count }),
                Utils.formatHumanDuration(album.total_duration),
            ].filter(Boolean);

            hero.innerHTML = `
                <div class="album-detail-cover">
                    ${coverSrc
                        ? `<img src="${coverSrc}" alt="${Utils.escapeHtml(album.album)}" onerror="window.Utils.handleCoverError(this)">`
                        : `<div class="album-no-cover-large">${ALBUM_ICONS.album}</div>`}
                </div>
                <div class="album-detail-info">
                    <div class="album-detail-type">${t('Album')}</div>
                    <h1 class="album-detail-title">${Utils.escapeHtml(album.album)}</h1>
                    <div class="album-detail-artist">${this._artistLinks(album.artist)}</div>
                    <div class="album-detail-meta">${Utils.escapeHtml(metaParts.join(' · '))}</div>
                    <div class="album-detail-actions">
                        <button class="album-play-btn" id="album-play-all" type="button" aria-label="${Utils.escapeHtml(t('Play Album'))}">
                            ${ALBUM_ICONS.play}
                            <span data-part="button-label">${t('Play Album')}</span>
                        </button>
                        <button class="album-action-btn" id="album-shuffle-btn" type="button">
                            ${ALBUM_ICONS.shuffle}
                            <span>${t('Shuffle')}</span>
                        </button>
                        <button class="album-action-btn" id="album-queue-btn" type="button">
                            ${ALBUM_ICONS.queue}
                            <span>${t('Add to Queue')}</span>
                        </button>
                    </div>
                </div>
            `;

            if (coverSrc) {
                sampleAlbumTint(coverSrc).then((tint) => {
                    if (tint && token === this._albumRequestToken) {
                        hero.style.setProperty('--album-tint', tint);
                    }
                });
            }

            this._renderAlbumTracks(album, songs);

            document.getElementById('album-play-all')?.addEventListener('click', () => {
                this._playAlbum(songs, album.album);
            });
            document.getElementById('album-shuffle-btn')?.addEventListener('click', () => {
                this._playAlbum(songs, album.album, { shuffle: true });
            });
            document.getElementById('album-queue-btn')?.addEventListener('click', () => {
                this.player.addManyToQueue(songs);
            });
        } catch (e) {
            Logger.error('Album detail error:', e);
        }
    }

    // --- Recently Played View ---

    async switchToRecent({ updateUrl = true } = {}) {
        if (updateUrl) {
            return this.app.navigateTo('/recent');
        }

        this.currentView = 'recent';
        useContext().set('current-view-type', 'recent');
        this.hideAllViews();
        document.getElementById('recent-view').classList.remove('hidden');
        this.updateNav('nav-recent');
        document.querySelector('.section-title').textContent = t('Recently Played');
        document.getElementById('library-subtitle').textContent = t('Your listening history and stats');
        document.querySelector('.view-toggle')?.classList.add('hidden');
        document.getElementById('library-stats')?.classList.add('hidden');
        document.getElementById('playlist-menu-container')?.classList.add('hidden');
        await this.loadRecentTab('recent');
    }

    async loadRecentTab(tab) {
        // Keep the tab pills in sync no matter which entry point
        // (sidebar nav vs. pill click) triggered the load. Without this,
        // opening the view via the sidebar left the previously-selected
        // pill (e.g. "Listening Stats") highlighted over the wrong content.
        document.querySelectorAll('.recent-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.tab === tab);
        });
        const content = document.getElementById('recent-content');
        const stats = document.getElementById('recent-stats');
        content.classList.remove('hidden');
        stats.classList.add('hidden');

        if (tab === 'recent') {
            try {
                const res = await usePlaybackService().getRecentlyPlayed(50);
                if (res.error) return Logger.error('Failed to load recent:', res.error);
                this.recentCache = res.value.songs || [];
                this.renderSongList(content, this.recentCache, 'recent');
            } catch (e) {
                Logger.error('Recent load error:', e);
            }
        } else if (tab === 'top') {
            try {
                const res = await usePlaybackService().getTopSongs(50);
                if (res.error) return Logger.error('Failed to load top:', res.error);
                this.topCache = res.value.songs || [];
                this.renderSongList(content, this.topCache, 'top');
            } catch (e) {
                Logger.error('Top songs load error:', e);
            }
        } else if (tab === 'stats') {
            content.classList.add('hidden');
            stats.classList.remove('hidden');
            await this.loadStats(stats);
        }
    }

    renderSongList(container, songs, mode) {
        if (!songs.length) {
            container.innerHTML = `<div class="empty-state"><h3>${t('No History Yet')}</h3><p>${t('Play some songs to see them here.')}</p></div>`;
            return;
        }
        container.innerHTML = songs.map((song, idx) => `
            <div class="recent-song-row" data-song-id="${song.id}" data-index="${idx}">
                <div class="recent-song-num">${idx + 1}</div>
                <div class="recent-song-cover">
                    ${song.cover_path 
                        ? `<img src="/api/music/cover/${encodeURIComponent(song.cover_path)}" alt="" loading="lazy">`
                        : '<div class="recent-no-cover">♪</div>'}
                </div>
                <div class="recent-song-info">
                    <div class="recent-song-title">${Utils.escapeHtml(song.title)}</div>
                    <div class="recent-song-artist">${Utils.escapeHtml(song.artist)}</div>
                </div>
                ${mode === 'top' ? `<div class="recent-song-plays">${t('{count} plays', { count: song.play_count })}</div>` : ''}
                ${mode === 'recent' && song.played_at ? `<div class="recent-song-time">${this.timeAgo(song.played_at)}</div>` : ''}
                <div class="recent-song-duration">${Utils.formatDuration(song.duration)}</div>
            </div>
        `).join('');

        container.querySelectorAll('.recent-song-row').forEach(row => {
            row.addEventListener('click', () => {
                const idx = parseInt(row.dataset.index);
                const list = mode === 'top' ? this.topCache : this.recentCache;
                this.player.playSong(idx, list, { type: mode, id: null });
            });
        });
    }

    async loadStats(container) {
        try {
            const [statsRes, artistsRes, genresRes] = await Promise.all([
                usePlaybackService().getStats(),
                usePlaybackService().getTopArtists(10),
                usePlaybackService().getTopGenres(10)
            ]);

            if (statsRes.error) return Logger.error('Stats load error:', statsRes.error);

            const stats = statsRes.value.stats || {};
            const artists = artistsRes.value?.artists || [];
            const genres = genresRes.value?.genres || [];

            container.innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card">
                        <div class="stat-value">${stats.total_plays || 0}</div>
                        <div class="stat-label">${t('Total Plays')}</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">${stats.unique_songs || 0}</div>
                        <div class="stat-label">${t('Unique Songs')}</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">${stats.active_days || 0}</div>
                        <div class="stat-label">${t('Active Days')}</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">${Utils.formatHumanDuration(stats.total_seconds || 0)}</div>
                        <div class="stat-label">${t('Listening Time')}</div>
                    </div>
                </div>
                <div class="stats-section">
                    <h3>${t('Top Artists')}</h3>
                    <div class="stats-list">
                        ${artists.map((a, i) => `
                            <div class="stats-list-item">
                                <span class="stats-rank">${i + 1}</span>
                                <span class="stats-name">${Utils.escapeHtml(a.artist)}</span>
                                <span class="stats-count">${t('{count} plays', { count: a.play_count })}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
                <div class="stats-section">
                    <h3>${t('Top Genres')}</h3>
                    <div class="stats-list">
                        ${genres.map((g, i) => `
                            <div class="stats-list-item">
                                <span class="stats-rank">${i + 1}</span>
                                <span class="stats-name">${Utils.escapeHtml(g.genre)}</span>
                                <span class="stats-count">${t('{count} plays', { count: g.play_count })}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } catch (e) {
            Logger.error('Stats error:', e);
        }
    }

    async clearHistory() {
        if (!confirm(t('Clear all play history? This cannot be undone.'))) return;
        try {
            const res = await usePlaybackService().clearHistory();
            if (res.error) return Logger.error('Clear history error:', res.error);
            window.showToast?.('History cleared', 'success');
            this.recentCache = [];
            this.topCache = [];
            this.loadRecentTab('recent');
        } catch (e) {
            Logger.error('Clear history error:', e);
        }
    }

    timeAgo(isoString) {
        const date = new Date(isoString);
        const now = new Date();
        const diff = Math.floor((now - date) / 1000);
        if (diff < 60) return t('just now');
        const rtf = new Intl.RelativeTimeFormat(getLanguage(), { style: 'short' });
        if (diff < 3600) return rtf.format(-Math.floor(diff / 60), 'minute');
        if (diff < 86400) return rtf.format(-Math.floor(diff / 3600), 'hour');
        if (diff < 604800) return rtf.format(-Math.floor(diff / 86400), 'day');
        return date.toLocaleDateString();
    }

    // --- Smart Mix View ---

    async switchToSmartMix({ updateUrl = true } = {}) {
        if (updateUrl) {
            return this.app.navigateTo('/smart-mix');
        }

        this.currentView = 'smartmix';
        useContext().set('current-view-type', 'smartmix');
        this.hideAllViews();
        document.getElementById('smartmix-view').classList.remove('hidden');
        this.updateNav('nav-smartmix');
        document.querySelector('.section-title').textContent = t('Smart Mix');
        document.getElementById('library-subtitle').textContent = t('Made from your taste, always changing');
        document.querySelector('.view-toggle')?.classList.add('hidden');
        document.getElementById('library-stats')?.classList.add('hidden');
        document.getElementById('playlist-menu-container')?.classList.add('hidden');
        document.querySelector('.section-header')?.classList.remove('hidden');
        await this.mixes.show();
    }
}
