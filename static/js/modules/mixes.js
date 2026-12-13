/**
 * Smart Mix page.
 *
 * Personalised mixes from /api/smartmix/mixes: a Supermix feature, mood
 * pills, and horizontally scrolling shelves of cover-first cards. Each mix
 * takes a single flat tint from its own artwork (no invented palette).
 * Playing a mix queues it as an endless session: the player asks
 * /api/smartmix/more for songs that follow on from what is playing.
 */
import { Logger } from '../helper/logger.js';
import { Utils } from './utils.js';
import { t } from '../i18n/index.js';

const SHELVES = [
    { id: 'made', title: 'Made for you' },
    { id: 'fresh', title: 'From your listening' },
    { id: 'artists', title: 'Artists' },
];

const ICON = {
    play: '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    refresh: '<svg data-icon="refresh" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>',
    prev: '<svg data-icon="chevron-left" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>',
    next: '<svg data-icon="chevron-right" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"/></svg>',
    arrowBack: '<svg data-icon="arrow-back" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>',
    musicNote: '<svg data-icon="music-note" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>',
    moreVert: '<svg data-icon="more-vert" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>',
    gridView: '<svg data-icon="grid-view" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h8v8H3V3zm0 10h8v8H3v-8zm10-10h8v8h-8V3zm0 10h8v8h-8v-8z"/></svg>',
    listView: '<svg data-icon="list-view" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>',
};

const esc = (s) => Utils.escapeHtml(String(s ?? ''));
// Library covers are served by the cover route; external (YouTube) tracks carry
// an absolute cover_url that must be used as-is.
const coverUrl = (p) => (/^https?:\/\//.test(p) ? p : `/api/music/cover/${encodeURIComponent(p)}`);
const songCover = (s) => s.cover_path || s.cover_url || '';
const songKey = (s) => (s.id != null ? `id:${s.id}` : `vid:${s.videoId}`);

function fmtTotal(seconds) {
    const m = Math.round((seconds || 0) / 60);
    return m < 60
        ? t('{count} min', { count: m })
        : t('{hours} hr {minutes} min', { hours: Math.floor(m / 60), minutes: m % 60 });
}

// Mix names are built in English on the server (utils/mixes.py): fixed
// strings plus a few patterns that carry a number or an artist name.
function mixTitle(mix) {
    const title = mix.title || '';
    let m;
    if (mix.kind === 'my' && (m = title.match(/^My Mix (\d+)$/))) return t('My Mix {number}', { number: m[1] });
    if (mix.kind === 'artist' && (m = title.match(/^(.*) Mix$/))) return t('{name} Mix', { name: m[1] });
    return t(title);
}

function mixSubtitle(mix) {
    const sub = mix.subtitle || '';
    if (sub.endsWith(' and more')) return t('{names} and more', { names: sub.slice(0, -' and more'.length) });
    return t(sub);
}

function mixTag(mix) {
    const m = (mix.tag || '').match(/^(\d+) liked$/);
    return m ? t('{count} liked', { count: Number(m[1]) }) : t(mix.tag);
}

// --- artwork tint ---------------------------------------------------------

const TINT_CACHE_MAX = 64;
const tintCache = new Map();

/** Average colour of an image, weighted towards its more saturated pixels. */
function artworkTint(src) {
    if (tintCache.has(src)) {
        const cached = tintCache.get(src);
        tintCache.delete(src);
        tintCache.set(src, cached);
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
                    r += data[i] * w; g += data[i + 1] * w; b += data[i + 2] * w;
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
        if (result === null && tintCache.get(src) === promise) {
            tintCache.delete(src);
        }
        return result;
    });
    if (tintCache.size >= TINT_CACHE_MAX) {
        const oldestKey = tintCache.keys().next().value;
        tintCache.delete(oldestKey);
    }
    tintCache.set(src, promise);
    return promise;
}

function applyTint(el, mix) {
    const first = mix.covers?.[0];
    if (!el || !first) return;
    artworkTint(coverUrl(first)).then((c) => { if (c) el.style.setProperty('--tint', c); });
}

// --------------------------------------------------------------------------

export class MixesView {
    constructor(app, player) {
        this.app = app;
        this.player = player;
        this.mixes = [];
        this.byId = new Map();
        this.loading = null;
        this.loadedAt = 0;
        this.home = document.getElementById('mixes-home');
        this.detail = document.getElementById('mix-detail');
        this.status = document.getElementById('mixes-status');
        this._activeMix = null;
        this._shelfObservers = [];
        this.viewMode = localStorage.getItem('rainy_mix_view_mode') === 'list' ? 'list' : 'grid';
        // Keep the "playing" row/card current even when crossfade swaps audio decks.
        window.addEventListener('rainy:now-playing', (event) => {
            if (event.detail?.player === this.player) this._markPlaying();
        });
        this.detail?.addEventListener('contextmenu', (e) => {
            const item = e.target.closest('.song-card, .mix-track');
            if (!item || e.target.closest('.song-menu-btn') || !this._activeMix) return;
            const song = this._activeMix.songs?.[parseInt(item.dataset.index, 10)];
            if (!song || song.id == null || song.in_library === false || song.external) return;
            e.preventDefault();
            this._openSongMenu(e, song);
        });
    }

    // ---------------------------------------------------------------- data

    async show() {
        this._showHome();
        const stale = Date.now() - this.loadedAt > 5 * 60 * 1000;
        if (!this.mixes.length || stale) await this.load();
        else this.renderHome();
    }

    async load({ refresh = false } = {}) {
        if (this.loading) return this.loading;
        this._setStatus('loading');
        this.loading = (async () => {
            try {
                const res = await fetch(`/api/smartmix/mixes${refresh ? '?refresh=1' : ''}`);
                const data = await res.json();
                if (!res.ok || data.error) throw new Error(data.error || 'Could not build mixes');
                this.mixes = data.mixes || [];
                this.byId = new Map(this.mixes.map(m => [m.id, m]));
                this.loadedAt = Date.now();
                this._showHome();
                this.renderHome();
            } catch (e) {
                Logger.error('Mixes load error:', e);
                this._setStatus('error', e.message);
            } finally {
                this.loading = null;
            }
        })();
        return this.loading;
    }

    // -------------------------------------------------------------- render

    _disconnectShelfObservers() {
        for (const obs of this._shelfObservers) {
            obs.disconnect();
        }
        this._shelfObservers = [];
    }

    resetSession() {
        this._disconnectShelfObservers();
        this.mixes = [];
        this.byId.clear();
        this._activeMix = null;
        this.loading = null;
        this.loadedAt = 0;
        tintCache.clear();
        if (this.home) this.home.innerHTML = '';
        if (this.detail) this.detail.innerHTML = '';
    }

    _setStatus(kind, msg) {
        if (!this.status) return;
        if (kind === 'loading') {
            this._disconnectShelfObservers();
            this.home.innerHTML = '';
            this.status.classList.remove('hidden');
            this.status.innerHTML = `<div class="loading-container">
                <div class="loading-spinner"></div>
                <p class="loading-text">${t('Building your mixes…')}</p></div>`;
        } else if (kind === 'error') {
            this.status.classList.remove('hidden');
            this.status.innerHTML = `<div class="empty-state">
                <h3>${t('Couldn’t build your mixes')}</h3><p>${esc(t(msg || 'Something went wrong.'))}</p>
                <button class="mix-btn" id="mixes-retry" type="button">${t('Try again')}</button></div>`;
            this.status.querySelector('#mixes-retry')
                ?.addEventListener('click', () => this.load({ refresh: true }));
        } else {
            this.status.classList.add('hidden');
            this.status.innerHTML = '';
        }
    }

    /** A mix's artwork: 2x2 of its tracks' covers, a single cover, or the app's note fallback. */
    _cover(mix) {
        const covers = mix.covers || [];
        if (covers.length >= 4) {
            return `<div class="mix-mosaic">${covers.slice(0, 4).map(c =>
                `<img src="${coverUrl(c)}" alt="" loading="lazy">`).join('')}</div>`;
        }
        if (covers.length) return `<img src="${coverUrl(covers[0])}" alt="" loading="lazy">`;
        return '<div class="mix-nocover">♪</div>';
    }

    _meta(mix) {
        const count = t('{count} songs', { count: mix.count });
        const ext = mix.external_count
            ? ` · ${t('{count} new', { count: mix.external_count })}` : '';
        return `${count} · ${fmtTotal(mix.duration)}${ext}`;
    }

    _hero(mix) {
        return `
            <section class="mix-hero">
                <div class="mix-cover mix-hero-cover">${this._cover(mix)}</div>
                <div class="mix-hero-body">
                    <h2 class="mix-hero-title">${esc(mixTitle(mix))}</h2>
                    <p class="mix-hero-sub">${esc(mixSubtitle(mix))}</p>
                    <p class="mix-hero-meta">${this._meta(mix)}</p>
                    <div class="mix-actions">
                        <button class="album-play-btn mix-play" type="button" data-play="${esc(mix.id)}" aria-label="${esc(t('Play'))}">${ICON.play}<span data-part="button-label">${t('Play')}</span></button>
                        <button class="mix-btn" type="button" data-mix="${esc(mix.id)}">${t('See tracks')}</button>
                    </div>
                </div>
            </section>`;
    }

    _card(mix) {
        return `
            <div class="mix-card" role="button" tabindex="0" data-mix="${esc(mix.id)}">
                <div class="mix-cover">
                    ${this._cover(mix)}
                    <button class="mix-quickplay" type="button" data-play="${esc(mix.id)}"
                        aria-label="${esc(t('Play {title}', { title: mixTitle(mix) }))}">${ICON.play}</button>
                </div>
                <div class="mix-card-title">${esc(mixTitle(mix))}</div>
                <div class="mix-card-sub">${esc(mixSubtitle(mix))}</div>
            </div>`;
    }

    renderHome() {
        if (!this.home) return;
        this._disconnectShelfObservers();
        this._setStatus('done');
        if (!this.mixes.length) {
            this.home.innerHTML = `<div class="empty-state">
                <h3>${t('No mixes yet')}</h3>
                <p>${t('Add some music and play a few songs. Mixes are built from what you listen to.')}</p></div>`;
            return;
        }

        const hero = this.mixes.find(m => m.kind === 'supermix');
        const moods = this.mixes.filter(m => m.shelf === 'moods');

        const bar = `
            <div class="mix-bar">
                <div class="recent-tabs mix-moods">
                    ${moods.map(m => `<button class="recent-tab" type="button" data-mix="${esc(m.id)}">${esc(mixTitle(m))}</button>`).join('')}
                </div>
                <div class="mix-tools">
                    <button class="mix-btn" id="mixes-refresh" type="button"
                        title="${esc(t('Pick a new set of songs for each mix'))}">${ICON.refresh}${t('Refresh')}</button>
                </div>
            </div>`;

        const shelves = SHELVES.map(shelf => {
            const items = this.mixes.filter(m => m.shelf === shelf.id && m !== hero);
            if (!items.length) return '';
            return `
                <section class="mix-shelf">
                    <div class="mix-shelf-head">
                        <h3 class="section-heading">${esc(t(shelf.title))}</h3>
                        <div class="mix-nav">
                            <button class="icon-btn-small" type="button" data-scroll="-1" aria-label="${esc(t('Scroll left'))}">${ICON.prev}</button>
                            <button class="icon-btn-small" type="button" data-scroll="1" aria-label="${esc(t('Scroll right'))}">${ICON.next}</button>
                        </div>
                    </div>
                    <div class="mix-row">${items.map(m => this._card(m)).join('')}</div>
                </section>`;
        }).join('');

        this.home.innerHTML = bar + (hero ? this._hero(hero) : '') + shelves;

        if (hero) applyTint(this.home.querySelector('.mix-hero'), hero);

        this.home.querySelector('#mixes-refresh')?.addEventListener('click', (e) => {
            e.currentTarget.disabled = true;
            this.load({ refresh: true });
        });
        this.home.querySelectorAll('[data-play]').forEach(btn => btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.play(this.byId.get(btn.dataset.play));
        }));
        this.home.querySelectorAll('[data-mix]').forEach(el => {
            const open = () => this.openMix(el.dataset.mix);
            el.addEventListener('click', open);
            if (el.classList.contains('mix-card')) {
                el.addEventListener('keydown', (e) => {
                    if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
                });
            }
        });
        this.home.querySelectorAll('.mix-shelf').forEach(shelf => this._wireShelf(shelf));
    }

    /** Chevron buttons scroll the row one screenful; disabled at either end. */
    _wireShelf(shelf) {
        const row = shelf.querySelector('.mix-row');
        const [prev, next] = shelf.querySelectorAll('[data-scroll]');
        const nav = shelf.querySelector('.mix-nav');
        const sync = () => {
            nav.hidden = row.scrollWidth <= row.clientWidth + 2;   // nothing to scroll
            prev.disabled = row.scrollLeft <= 2;
            next.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
        };
        shelf.querySelectorAll('[data-scroll]').forEach(btn => btn.addEventListener('click', () =>
            row.scrollBy({ left: Number(btn.dataset.scroll) * row.clientWidth * 0.85, behavior: 'smooth' })));
        row.addEventListener('scroll', sync, { passive: true });
        const observer = new ResizeObserver(sync);
        observer.observe(row);
        this._shelfObservers.push(observer);
        sync();
    }

    // -------------------------------------------------------------- detail

    _artistLinks(rawArtist) {
        return Utils.splitArtists(rawArtist || 'Unknown Artist')
            .map(name => `<span class="song-artist-link" data-artist="${esc(name)}">${esc(name)}</span>`)
            .join(', ');
    }

    _openSongMenu(event, song) {
        if (!song || song.id == null || !this.app?.showContextMenu) return;
        const full = (this.app.librarySongs || []).find(s => String(s.id) === String(song.id));
        const target = full || song;
        this.app.showContextMenu(event, {
            songId: target.id,
            songTitle: target.title,
            songArtist: target.artist,
            songAlbum: target.album || '',
            songDuration: target.duration || 0,
            songCover: (target.cover_path || target.cover || '').replace(/\\/g, '/') || null,
            songGenre: target.genre || null,
        });
    }

    _setViewMode(mode) {
        this.viewMode = mode === 'list' ? 'list' : 'grid';
        try {
            localStorage.setItem('rainy_mix_view_mode', this.viewMode);
        } catch { /* ignore storage errors */ }
        if (this._activeMix) this._renderTracks(this._activeMix);
    }

    _showHome() {
        this._activeMix = null;
        this.detail?.classList.add('hidden');
        this.home?.classList.remove('hidden');
        document.querySelector('.section-header')?.classList.remove('hidden');
    }

    _renderTracks(mix) {
        const container = this.detail?.querySelector('#mix-detail-tracks');
        if (!container) return;
        const songs = mix.songs || [];
        if (!songs.length) {
            container.innerHTML = `<div class="empty-state"><h3>${t('No Music Found')}</h3></div>`;
            return;
        }

        const isGrid = this.viewMode !== 'list';
        const headerBar = `
            <div class="mix-songs-header">
                <h2 class="section-heading">${t('Songs')}</h2>
                <div class="view-toggle">
                    <button class="view-toggle-btn${isGrid ? ' active' : ''}" id="mix-grid-view-btn" type="button"
                        title="${esc(t('Grid View'))}" aria-label="${esc(t('Grid view'))}" aria-pressed="${isGrid}">
                        ${ICON.gridView}
                    </button>
                    <button class="view-toggle-btn${!isGrid ? ' active' : ''}" id="mix-list-view-btn" type="button"
                        title="${esc(t('List View'))}" aria-label="${esc(t('List view'))}" aria-pressed="${!isGrid}">
                        ${ICON.listView}
                    </button>
                </div>
            </div>
        `;

        if (isGrid) {
            const cards = songs.map((s, i) => {
                const ext = s.in_library === false || s.external;
                const cov = songCover(s);
                const canMenu = !ext && s.id != null;
                return `
                    <div class="song-card fade-in mix-track-item${ext ? ' mix-track-external' : ''}" role="button" tabindex="0"
                        aria-label="${esc(t('Play {title} by {artist}', { title: s.title, artist: s.artist }))}"
                        data-song="${esc(songKey(s))}" data-index="${i}">
                        ${canMenu ? `
                            <button class="song-menu-btn" type="button"
                                aria-label="${esc(t('More actions for {title}', { title: s.title }))}"
                                data-index="${i}">${ICON.moreVert}</button>
                        ` : ''}
                        <div class="song-artwork">
                            ${cov
                                ? `<img src="${esc(coverUrl(cov))}" alt="${esc(s.title)}" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                                : ICON.musicNote}
                            ${ext ? `<span class="mix-card-new-badge" title="${esc(t('Not in your library yet'))}">${t('New')}</span>` : ''}
                            <div class="song-artwork-overlay">
                                <div class="play-btn-overlay">${ICON.play}</div>
                            </div>
                        </div>
                        <div class="song-info">
                            <div class="song-title">${esc(s.title)}</div>
                            <div class="song-artist">${this._artistLinks(s.artist)}</div>
                            <div class="song-duration">${Utils.formatDuration(s.duration)}</div>
                        </div>
                    </div>
                `;
            }).join('');
            container.innerHTML = `${headerBar}<div class="mix-songs-grid">${cards}</div>`;
        } else {
            const rows = songs.map((s, i) => {
                const ext = s.in_library === false || s.external;
                const cov = songCover(s);
                const canMenu = !ext && s.id != null;
                return `
                    <div class="recent-song-row mix-track mix-track-item${ext ? ' mix-track-external' : ''}${canMenu ? ' has-menu' : ''}"
                        role="button" tabindex="0"
                        aria-label="${esc(t('Play {title} by {artist}', { title: s.title, artist: s.artist }))}"
                        data-song="${esc(songKey(s))}" data-index="${i}">
                        <div class="recent-song-num">${i + 1}</div>
                        <div class="recent-song-cover">${cov
                            ? `<img src="${esc(coverUrl(cov))}" alt="" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                            : `<div class="recent-no-cover">${ICON.musicNote}</div>`}</div>
                        <div class="recent-song-info">
                            <div class="recent-song-title">${esc(s.title)}${ext
                                ? `<span class="mix-new-badge" title="${esc(t('Not in your library yet'))}">${t('New')}</span>` : ''}</div>
                            <div class="recent-song-artist">${this._artistLinks(s.artist)}</div>
                        </div>
                        <div class="recent-song-duration">${Utils.formatDuration(s.duration)}</div>
                        ${canMenu ? `
                            <button class="song-menu-btn" type="button"
                                aria-label="${esc(t('More actions for {title}', { title: s.title }))}"
                                data-index="${i}">${ICON.moreVert}</button>
                        ` : ''}
                    </div>
                `;
            }).join('');
            container.innerHTML = `${headerBar}<div class="mix-tracks-list">${rows}</div>`;
        }

        container.querySelector('#mix-grid-view-btn')?.addEventListener('click', () => this._setViewMode('grid'));
        container.querySelector('#mix-list-view-btn')?.addEventListener('click', () => this._setViewMode('list'));

        container.querySelectorAll('.mix-track-item').forEach(item => {
            const playItem = () => this.play(mix, { index: parseInt(item.dataset.index, 10) });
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

        container.querySelectorAll('.song-menu-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._openSongMenu(e, songs[parseInt(btn.dataset.index, 10)]);
            });
        });

        this._markPlaying();
    }

    openMix(id) {
        const mix = this.byId.get(id);
        if (!mix || !this.detail) return;
        this._activeMix = mix;
        this.home?.classList.add('hidden');
        document.querySelector('.section-header')?.classList.add('hidden');
        this.detail.classList.remove('hidden');

        const main = document.getElementById('app-main');
        if (main) main.scrollTop = 0;

        this.detail.innerHTML = `
            <button class="album-back-btn" id="mix-back" type="button">${ICON.arrowBack}<span>${t('Back to Smart Mix')}</span></button>
            <div class="mix-detail-head">
                <div class="mix-cover mix-detail-cover">${this._cover(mix)}</div>
                <div class="mix-detail-info">
                    <h1 class="mix-detail-title">${esc(mixTitle(mix))}</h1>
                    <p class="mix-hero-sub">${esc(mixSubtitle(mix))}</p>
                    <p class="mix-hero-meta">${mix.tag ? `${esc(mixTag(mix))} · ` : ''}${this._meta(mix)}</p>
                    <div class="mix-actions">
                        <button class="album-play-btn mix-play" id="mix-play" type="button" aria-label="${esc(t('Play'))}">${ICON.play}<span data-part="button-label">${t('Play')}</span></button>
                        <button class="mix-btn" id="mix-shuffle" type="button">${t('Shuffle')}</button>
                        <button class="mix-btn" id="mix-save" type="button">${t('Save as playlist')}</button>
                    </div>
                </div>
            </div>
            <div class="mix-tracks" id="mix-detail-tracks"></div>`;

        applyTint(this.detail.querySelector('.mix-detail-head'), mix);
        this.detail.querySelector('#mix-back').addEventListener('click', () => this._showHome());
        this.detail.querySelector('#mix-play').addEventListener('click', () => this.play(mix));
        this.detail.querySelector('#mix-shuffle').addEventListener('click', () => this.play(mix, { shuffle: true }));
        this.detail.querySelector('#mix-save').addEventListener('click', (e) => this.save(mix, e.currentTarget));
        this._renderTracks(mix);
    }

    _markPlaying() {
        const cur = this.player.currentSong;
        const key = cur ? songKey(cur) : null;
        this.detail?.querySelectorAll('.mix-track-item').forEach(item => {
            const isPlaying = key != null && item.dataset.song === key;
            item.classList.toggle('playing', isPlaying);
            item.setAttribute('aria-current', isPlaying ? 'true' : 'false');
        });
    }

    // ------------------------------------------------------------ playback

    play(mix, { index = 0, shuffle = false } = {}) {
        if (!mix?.songs?.length) return;
        const songs = [...mix.songs];   // the player appends to its queue; never hand it our copy
        if (shuffle) {
            for (let i = songs.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [songs[i], songs[j]] = [songs[j], songs[i]];
            }
            index = 0;
        }
        this.player.playSong(index, songs, { type: 'smartmix', id: mix.id, endless: true });
    }

    async save(mix, btn) {
        if (btn.disabled) return;
        // External (not-in-library) tracks have no song id yet; a playlist can
        // only hold library songs. Keep them out, and say so if nothing remains.
        const ids = mix.songs.map(s => s.id).filter(id => id != null);
        if (!ids.length) {
            window.showToast?.(t('Add these songs to your library first, then save the mix'), 'info');
            return;
        }
        btn.disabled = true;
        const generic = mix.kind === 'supermix' || mix.kind === 'my' || mix.kind === 'mood';
        try {
            const res = await fetch('/api/smartmix/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: generic ? `${mixTitle(mix)} ${new Date().toLocaleDateString()}` : mixTitle(mix),
                    song_ids: ids,
                }),
            });
            const data = await res.json();
            if (!res.ok || data.error) throw new Error(data.error || 'Could not save');
            window.showToast?.(t('Saved “{name}” ({count} songs)', { name: data.name, count: data.count }), 'success');
            this.app.loadPlaylists?.();
        } catch (e) {
            Logger.error('Save mix error:', e);
            window.showToast?.(e.message, 'error');
        } finally {
            btn.disabled = false;
        }
    }
}
