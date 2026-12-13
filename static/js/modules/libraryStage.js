/**
 * Rainy Music Player - Library Stage Module
 *
 * Powers the Library header experience:
 *  - Compact auto-scrolling spotlight banner (2-4 user-relevant highlights:
 *    Smart Mix, Recently Added, Insights, and active Listen Together sessions)
 *  - Live Friend Activity card
 *  - Quick Library filter tabs (All, Favorites, Recent) with sliding indicator
 *  - Curated borderless horizontal shelves (Your Playlists, On Repeat / Quick Picks)
 */
import { PLAYLIST_ICONS, playlistIconName } from '../data/playlist-icons.js';
import { useContext } from '../helper/context.js';
import { Logger } from '../helper/logger.js';
import { RequestHelper } from '../helper/request.js';
import { t } from '../i18n/index.js';
import { useFriendsService } from '../services/friends.js';
import { useInsightsService } from '../services/insights.js';
import { usePlaybackService } from '../services/playback.js';
import { usePlaylistService } from '../services/playlist.js';
import { useRatingService } from '../services/rating.js';
import { playlistDisplayName } from './playlists.js';
import { Utils } from './utils.js';

const SLIDE_INTERVAL_MS = 8000;
const MAX_SLIDES = 4;

const ICON_NOTE = '<svg data-icon="music-note" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>';
const ICON_PLAY = '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const ICON_ARROW = '<svg data-icon="arrow-forward" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z"/></svg>';
const ICON_REFRESH = '<svg data-icon="refresh" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';
const ICON_MORE = '<svg data-icon="more-vert" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>';
const ICON_PREV = '<svg data-icon="chevron-left" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>';
const ICON_NEXT = '<svg data-icon="chevron-right" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"/></svg>';

const shelfCleanups = new WeakMap();

function prefersReducedMotion() {
    return typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Enhance any `.horizontal-scroll-container` with edge scroll arrows
 * and smooth mouse drag-to-scroll (with gentle momentum) without leaking
 * global window listeners or thrashing layout on scroll.
 */
export function wireHorizontalShelf(container) {
    if (!container || container.dataset.shelfWired) return shelfCleanups.get(container) || null;
    const scroller = container.querySelector('.horizontal-scroll-content');
    if (!scroller) return null;
    container.dataset.shelfWired = '1';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'shelf-scroll-btn prev is-edge';
    prevBtn.setAttribute('aria-label', t('Scroll left'));
    prevBtn.disabled = true;
    prevBtn.innerHTML = ICON_PREV;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'shelf-scroll-btn next is-edge';
    nextBtn.setAttribute('aria-label', t('Scroll right'));
    nextBtn.disabled = true;
    nextBtn.innerHTML = ICON_NEXT;

    container.append(prevBtn, nextBtn);

    let lastCanLeft = null;
    let lastCanRight = null;
    let syncRaf = 0;
    let momentumRaf = 0;

    const stopMomentum = () => {
        if (momentumRaf) {
            cancelAnimationFrame(momentumRaf);
            momentumRaf = 0;
        }
    };

    const syncNow = () => {
        syncRaf = 0;
        const maxScroll = scroller.scrollWidth - scroller.clientWidth;
        const canLeft = scroller.scrollLeft > 4;
        const canRight = maxScroll - scroller.scrollLeft > 4;

        // Only mutate the DOM when edge state actually changes (0 work on mid-scroll frames).
        if (canLeft !== lastCanLeft) {
            lastCanLeft = canLeft;
            prevBtn.classList.toggle('is-edge', !canLeft);
            prevBtn.disabled = !canLeft;
            container.classList.toggle('can-scroll-left', canLeft);
        }
        if (canRight !== lastCanRight) {
            lastCanRight = canRight;
            nextBtn.classList.toggle('is-edge', !canRight);
            nextBtn.disabled = !canRight;
            container.classList.toggle('can-scroll-right', canRight);
        }
    };

    const scheduleSync = () => {
        if (!syncRaf) {
            syncRaf = requestAnimationFrame(syncNow);
        }
    };

    const step = (dir) => {
        stopMomentum();
        const delta = Math.max(360, Math.round(scroller.clientWidth * 0.78));
        scroller.scrollBy({
            left: dir * delta,
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
    };

    const onPrevClick = (e) => { e.stopPropagation(); step(-1); };
    const onNextClick = (e) => { e.stopPropagation(); step(1); };
    const onWheel = () => stopMomentum();

    prevBtn.addEventListener('click', onPrevClick);
    nextBtn.addEventListener('click', onNextClick);
    scroller.addEventListener('scroll', scheduleSync, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: true });

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(scheduleSync);
        resizeObserver.observe(scroller);
    }

    // Smooth click-and-drag panning: attach window listeners ONLY while dragging
    // so removed shelves never leak global pointermove handlers.
    let dragStartX = 0;
    let dragStartScroll = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocity = 0;
    let isPointerDown = false;
    let didDrag = false;
    let activePointerId = null;

    const onPointerMove = (e) => {
        if (!isPointerDown) return;
        const dx = e.clientX - dragStartX;
        if (!didDrag && Math.abs(dx) > 6) {
            didDrag = true;
            scroller.classList.add('is-dragging');
            try {
                if (activePointerId != null && scroller.setPointerCapture) {
                    scroller.setPointerCapture(activePointerId);
                }
            } catch { /* ignore if pointer cannot be captured */ }
        }
        if (didDrag) {
            const now = performance.now();
            const dt = Math.max(1, now - lastTime);
            const instantVelocity = (lastX - e.clientX) / dt; // px/ms
            velocity = velocity * 0.5 + instantVelocity * 0.5;
            lastX = e.clientX;
            lastTime = now;
            scroller.scrollLeft = dragStartScroll - dx;
        }
    };

    const detachDragWindowListeners = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
    };

    const runMomentum = (initialVelocityPxPerFrame) => {
        stopMomentum();
        if (prefersReducedMotion()) return;
        let v = Math.max(-42, Math.min(42, initialVelocityPxPerFrame));
        const tick = () => {
            if (Math.abs(v) < 0.35) {
                momentumRaf = 0;
                return;
            }
            const before = scroller.scrollLeft;
            scroller.scrollLeft = before + v;
            if (Math.abs(scroller.scrollLeft - before) < 0.25) {
                momentumRaf = 0;
                return;
            }
            v *= 0.91;
            momentumRaf = requestAnimationFrame(tick);
        };
        momentumRaf = requestAnimationFrame(tick);
    };

    const onPointerEnd = () => {
        if (!isPointerDown) return;
        isPointerDown = false;
        detachDragWindowListeners();
        try {
            if (activePointerId != null && scroller.hasPointerCapture?.(activePointerId)) {
                scroller.releasePointerCapture(activePointerId);
            }
        } catch { /* ignore */ }
        activePointerId = null;
        scroller.classList.remove('is-dragging');

        if (didDrag) {
            const suppress = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
            scroller.addEventListener('click', suppress, { capture: true, once: true });
            setTimeout(() => scroller.removeEventListener('click', suppress, { capture: true }), 40);
            didDrag = false;

            const ageMs = performance.now() - lastTime;
            if (ageMs < 90 && Math.abs(velocity) > 0.12) {
                runMomentum(velocity * 16.6);
            }
        }
    };

    const onPointerDown = (e) => {
        if (e.button !== 0 || e.pointerType !== 'mouse') return;
        if (e.target.closest('button, a')) return;
        stopMomentum();
        isPointerDown = true;
        didDrag = false;
        activePointerId = e.pointerId;
        dragStartX = e.clientX;
        lastX = e.clientX;
        lastTime = performance.now();
        velocity = 0;
        dragStartScroll = scroller.scrollLeft;
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerEnd);
        window.addEventListener('pointercancel', onPointerEnd);
    };

    scroller.addEventListener('pointerdown', onPointerDown);
    scheduleSync();

    const cleanup = () => {
        stopMomentum();
        if (syncRaf) {
            cancelAnimationFrame(syncRaf);
            syncRaf = 0;
        }
        detachDragWindowListeners();
        resizeObserver?.disconnect();
        prevBtn.removeEventListener('click', onPrevClick);
        nextBtn.removeEventListener('click', onNextClick);
        scroller.removeEventListener('scroll', scheduleSync);
        scroller.removeEventListener('wheel', onWheel);
        scroller.removeEventListener('pointerdown', onPointerDown);
        delete container.dataset.shelfWired;
        shelfCleanups.delete(container);
    };
    shelfCleanups.set(container, cleanup);
    return cleanup;
}

/**
 * Disconnect observers, cancel rAFs, and detach drag listeners for any
 * wired `.horizontal-scroll-container` at or inside `root`.
 */
export function cleanupHorizontalShelves(root) {
    if (!root) return;
    if (root.classList?.contains('horizontal-scroll-container')) {
        shelfCleanups.get(root)?.();
    }
    root.querySelectorAll?.('.horizontal-scroll-container').forEach((el) => {
        shelfCleanups.get(el)?.();
    });
}

const esc = (s) => Utils.escapeHtml(String(s ?? ''));

function shuffleArray(list) {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function coverSrc(pathOrUrl, overrides = {}, versions = {}, songId = null, width = 360) {
    const raw = (songId != null && overrides[songId]) || pathOrUrl || '';
    if (!raw) return '';
    if (/^https?:\/\//.test(raw)) return raw;
    const params = [];
    if (width) params.push(`w=${width}`);
    if (songId != null && versions[songId]) params.push(`t=${encodeURIComponent(versions[songId])}`);
    const query = params.length ? `?${params.join('&')}` : '';
    return `/api/music/cover/${encodeURIComponent(raw)}${query}`;
}

export class LibraryStage {
    /**
     * @param {import('../app.js').RainyApp} app
     */
    constructor(app) {
        this.app = app;
        this.slides = [];
        this.activeIndex = 0;
        this.mixes = [];
        this.insights = null;
        this.recentSongs = [];
        this.recentIds = new Set();
        this.customPicks = null;
        this.activeFilter = 'all';
        this.likedIds = null;
        this._timer = null;
        this._remainingMs = SLIDE_INTERVAL_MS;
        this._startedAt = 0;
        this._paused = false;
        this._isVisible = false;
        this._searchActive = false;
        this._fetchToken = 0;
        this._lastLoadedAt = 0;
        this._hasRenderedSlide = false;
        this._repeatSongs = [];
        this._lastCuratedKey = '';
        this._lastSlidesKey = '';
        this._lastFriendsKey = '';
        this._progressRaf = 0;
        this._slideResetRaf = 0;
        this._indicatorRaf = 0;

        this.stageEl = document.getElementById('library-stage');
        this.spotlightEl = document.getElementById('library-spotlight');
        this.trackEl = document.getElementById('library-spotlight-track');
        this.prevBtn = document.getElementById('library-spotlight-prev');
        this.nextBtn = document.getElementById('library-spotlight-next');
        this.progressEl = document.getElementById('library-spotlight-progress');
        this.friendsListEl = document.getElementById('library-friends-list');
        this.friendsOnlineEl = document.getElementById('library-friends-online');
        this.friendsOpenBtn = document.getElementById('library-friends-open');
        this._fallbackFriends = null;
        this.filterTabsEl = document.getElementById('library-filter-tabs');
        this.filterIndicatorEl = null;
        this.curatedShelvesEl = document.getElementById('library-curated-shelves');

        this._initFilterIndicator();
        this._bindEvents();
        if (this.curatedShelvesEl && this.app.bindRightClickEvents) {
            this.app.bindRightClickEvents(this.curatedShelvesEl);
        }
    }

    _initFilterIndicator() {
        if (!this.filterTabsEl) return;
        let indicator = this.filterTabsEl.querySelector('.library-filter-indicator');
        if (!indicator) {
            indicator = document.createElement('span');
            indicator.className = 'library-filter-indicator';
            indicator.setAttribute('aria-hidden', 'true');
            this.filterTabsEl.appendChild(indicator);
        }
        this.filterIndicatorEl = indicator;
        this.filterTabsEl.classList.add('has-indicator');

        if (typeof ResizeObserver !== 'undefined') {
            new ResizeObserver(() => this._positionFilterIndicator(false)).observe(this.filterTabsEl);
        }
    }

    _positionFilterIndicator(animate = true) {
        if (!this.filterTabsEl || !this.filterIndicatorEl) return;
        if (this._indicatorRaf) cancelAnimationFrame(this._indicatorRaf);
        this._indicatorRaf = requestAnimationFrame(() => {
            this._indicatorRaf = 0;
            const activeTab = this.filterTabsEl?.querySelector('.library-filter-tab.active');
            if (!activeTab) return;
            const x = activeTab.offsetLeft;
            const w = activeTab.offsetWidth;
            if (!w) return;
            if (!animate || prefersReducedMotion()) {
                this.filterIndicatorEl.classList.add('no-transition');
            } else {
                this.filterIndicatorEl.classList.remove('no-transition');
            }
            this.filterIndicatorEl.style.transform = `translate3d(${x}px, 0, 0) scaleX(${w})`;
            this.filterIndicatorEl.classList.add('is-ready');
        });
    }

    _bindEvents() {
        this.prevBtn?.addEventListener('click', () => this.step(-1));
        this.nextBtn?.addEventListener('click', () => this.step(1));
        this.trackEl?.addEventListener('click', (e) => {
            const btn = e.target.closest('.library-spotlight-cta');
            if (!btn) return;
            const idx = Number(btn.dataset.slideIndex);
            const slide = this.slides[Number.isFinite(idx) ? idx : this.activeIndex];
            if (slide && typeof slide.onAction === 'function') {
                slide.onAction();
            }
        });

        // Pause auto-advance in place (preserving remaining time) on hover/focus.
        if (this.spotlightEl) {
            this.spotlightEl.addEventListener('mouseenter', () => this._setPaused(true));
            this.spotlightEl.addEventListener('mouseleave', () => this._setPaused(false));
            this.spotlightEl.addEventListener('focusin', () => this._setPaused(true));
            this.spotlightEl.addEventListener('focusout', (e) => {
                if (!this.spotlightEl.contains(e.relatedTarget)) {
                    this._setPaused(false);
                }
            });
        }

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this._pauseTimerPreservingProgress();
            } else if (this._isVisible && !this._paused) {
                this._resumeTimer();
            }
        });

        // Friend Activity card -> open Friends view
        this.friendsOpenBtn?.addEventListener('click', () => {
            this.app.openFriendsView?.();
        });

        // Delegated listeners on Friend Activity list (bound once)
        if (this.friendsListEl) {
            this.friendsListEl.addEventListener('click', (e) => {
                const playBtn = e.target.closest('[data-play-friend-song]');
                if (playBtn) {
                    e.stopPropagation();
                    const libSongs = this.app.librarySongs || this.app.songs || [];
                    const id = playBtn.dataset.playFriendSong;
                    const idx = libSongs.findIndex((s) => String(s.id) === String(id));
                    if (idx >= 0 && window.player) {
                        window.player.playSong(idx, libSongs, { type: 'library', id: null });
                    }
                    return;
                }
                const row = e.target.closest('.library-friend-row');
                if (!row) return;
                const id = Number(row.dataset.friendId);
                if (Number.isFinite(id) && window.chatModule?.openChat) {
                    window.chatModule.openChat(id);
                } else {
                    this.app.openFriendsView?.();
                }
            });

            this.friendsListEl.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const row = e.target.closest('.library-friend-row');
                if (!row || e.target !== row) return;
                e.preventDefault();
                row.click();
            });
        }

        // Delegated listeners on Curated Shelves (bound once — zero per-card closures)
        if (this.curatedShelvesEl) {
            this.curatedShelvesEl.addEventListener('click', async (e) => {
                // Play playlist button
                const playPlBtn = e.target.closest('[data-play-playlist]');
                if (playPlBtn) {
                    e.stopPropagation();
                    const id = Number(playPlBtn.dataset.playPlaylist);
                    if (!Number.isFinite(id) || !window.player) return;
                    const res = await usePlaylistService().fetch(id).catch(() => null);
                    const songs = res && !res.error && Array.isArray(res.value?.songs) ? res.value.songs : [];
                    if (songs.length) {
                        window.player.playSong(0, [...songs], { type: 'playlist', id });
                    } else {
                        this.app.openPlaylist?.(id);
                    }
                    return;
                }

                // Refresh On Repeat / Quick Picks button
                const refreshBtn = e.target.closest('[data-refresh-picks]');
                if (refreshBtn) {
                    const allSongs = this.app.librarySongs || this.app.songs || [];
                    this._renderCuratedShelves(allSongs, { shuffleFresh: true, force: true });
                    const newBtn = this.curatedShelvesEl.querySelector('[data-refresh-picks]');
                    if (newBtn) {
                        newBtn.classList.add('is-spinning');
                        setTimeout(() => newBtn.classList.remove('is-spinning'), 420);
                    }
                    return;
                }

                // 3-dots song context menu button
                const menuBtn = e.target.closest('.song-menu-btn');
                if (menuBtn) {
                    e.stopPropagation();
                    const allSongs = this.app.librarySongs || this.app.songs || [];
                    const full = allSongs.find((s) => String(s.id) === String(menuBtn.dataset.songId));
                    const data = full ? {
                        songId: full.id,
                        songTitle: full.title,
                        songArtist: full.artist,
                        songAlbum: full.album || '',
                        songDuration: full.duration || 0,
                        songCover: (full.cover_path || '').replace(/\\/g, '/') || null,
                        songGenre: full.genre || null,
                    } : menuBtn.dataset;
                    this.app.showContextMenu?.(e, data);
                    return;
                }

                // Playlist card click
                const plCard = e.target.closest('[data-playlist-id]');
                if (plCard) {
                    const id = Number(plCard.dataset.playlistId);
                    if (Number.isFinite(id)) this.app.openPlaylist?.(id);
                    return;
                }

                // Artist link handled globally
                if (e.target.closest('.song-artist-link')) return;

                // On Repeat / Quick Picks card click
                const repeatCard = e.target.closest('[data-repeat-index]');
                if (repeatCard && window.player) {
                    const idx = Number(repeatCard.dataset.repeatIndex);
                    if (Number.isFinite(idx) && this._repeatSongs[idx]) {
                        window.player.playSong(idx, [...this._repeatSongs], { type: 'library', id: null });
                    }
                }
            });

            this.curatedShelvesEl.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                if (e.target.closest('button, a')) return;
                const card = e.target.closest('[data-playlist-id], [data-repeat-index]');
                if (!card || e.target !== card) return;
                e.preventDefault();
                card.click();
            });
        }

        // Quick filter tabs (All, Favorites, Recent) — delegated
        this.filterTabsEl?.addEventListener('click', (e) => {
            const btn = e.target.closest('.library-filter-tab');
            if (!btn) return;
            const filter = btn.dataset.filter || 'all';
            this.setFilter(filter);
        });

        // Track view transitions via global context
        useContext().listen('current-view-type', (_path, _old, view) => {
            const isLibrary = view === 'library';
            this._updateVisibility(isLibrary);
            if (isLibrary) {
                this._syncFilterButtons(false);
                this.refresh({ soft: true });
            }
        });
    }

    /** Hide stage while searching so matching songs surface immediately. */
    setSearchActive(active) {
        this._searchActive = Boolean(active);
        if (this._searchActive && this.activeFilter !== 'all') {
            this.activeFilter = 'all';
            this._syncFilterButtons(false);
            if (this.app.librarySongs?.length) {
                this.app.songs = [...this.app.librarySongs];
                this.app.sections = this.app._cloneSections
                    ? this.app._cloneSections(this.app.librarySections || [])
                    : JSON.parse(JSON.stringify(this.app.librarySections || []));
            }
        }
        this._updateVisibility(useContext().get('current-view-type') === 'library');
    }

    /** Reset state on logout / session teardown. */
    reset() {
        this._stopTimer();
        if (this._progressRaf) { cancelAnimationFrame(this._progressRaf); this._progressRaf = 0; }
        if (this._slideResetRaf) { cancelAnimationFrame(this._slideResetRaf); this._slideResetRaf = 0; }
        if (this._indicatorRaf) { cancelAnimationFrame(this._indicatorRaf); this._indicatorRaf = 0; }
        this._cleanupCuratedShelves();
        this.slides = [];
        this.mixes = [];
        this.insights = null;
        this.recentSongs = [];
        this.recentIds = new Set();
        this.customPicks = null;
        this.likedIds = null;
        this._repeatSongs = [];
        this._lastCuratedKey = '';
        this._lastSlidesKey = '';
        this._lastFriendsKey = '';
        this.activeIndex = 0;
        this.activeFilter = 'all';
        this._remainingMs = SLIDE_INTERVAL_MS;
        this._hasRenderedSlide = false;
        this._paused = false;
        this._searchActive = false;
        this._lastLoadedAt = 0;
        this._fallbackFriends = null;
        this.spotlightEl?.classList.remove('is-paused');
        this._syncFilterButtons(false);
        this.stageEl?.classList.add('hidden');
        this.curatedShelvesEl?.classList.add('hidden');
        if (this.curatedShelvesEl) this.curatedShelvesEl.innerHTML = '';
    }

    _cleanupCuratedShelves() {
        cleanupHorizontalShelves(this.curatedShelvesEl);
    }

    /** Refresh stage data (slides + quick play metadata) from live library & APIs. */
    async refresh({ soft = false } = {}) {
        const allSongs = this.app.librarySongs || this.app.songs || [];
        const isLibrary = useContext().get('current-view-type') === 'library';

        if (!allSongs.length) {
            this._updateVisibility(false);
            return;
        }

        // Skip redundant network requests when returning to Library within 45s.
        if (soft && this.slides.length && (Date.now() - this._lastLoadedAt) < 45000) {
            this._updateVisibility(isLibrary);
            return;
        }

        const token = ++this._fetchToken;

        // Render local slides immediately so there is zero blank flash.
        this._rebuildWithLocalData(allSongs);
        this._updateVisibility(isLibrary);

        const [mixesData, recentData, insightsData, likedData] = await Promise.all([
            this._fetchMixes(),
            usePlaybackService().getRecentlyPlayed(40).catch(() => null),
            useInsightsService().getSummary().catch(() => null),
            useRatingService().getLikedIds().catch(() => null),
        ]);

        if (token !== this._fetchToken) return;
        this._lastLoadedAt = Date.now();

        this.mixes = Array.isArray(mixesData) ? mixesData : [];
        this.insights = insightsData && !insightsData.error ? insightsData.value : null;
        this.recentSongs = Array.isArray(recentData?.value?.songs) ? recentData.value.songs : [];
        this.recentIds = new Set(
            this.recentSongs
                .map((s) => s.id ?? s.song_id)
                .filter((id) => id != null)
        );

        if (likedData && !likedData.error && Array.isArray(likedData.value?.song_ids)) {
            this.likedIds = new Set(likedData.value.song_ids);
        }

        this._renderCuratedShelves(allSongs);
        this.renderFriendsActivity();

        const prevSlideId = this.slides[this.activeIndex]?.id;
        this.slides = this._buildSlides({
            allSongs,
            mixes: this.mixes,
            insights: this.insights,
        });

        if (this.activeIndex >= this.slides.length) {
            this.activeIndex = 0;
        }

        const nextSlideId = this.slides[this.activeIndex]?.id;
        const slideChanged = prevSlideId && nextSlideId && prevSlideId !== nextSlideId;
        const trackUpdated = this._renderTrack();
        if (trackUpdated || slideChanged || !this._timer) {
            this._updateSlidePosition({
                animate: Boolean(slideChanged),
                resetTimer: Boolean(slideChanged || !this._timer),
            });
        }
        this._updateVisibility(useContext().get('current-view-type') === 'library');
    }

    async _fetchMixes() {
        try {
            const res = await RequestHelper.request('/api/smartmix/mixes');
            if (res.error || !res.value) return [];
            const data = await res.value.json();
            return data && Array.isArray(data.mixes) ? data.mixes : [];
        } catch (e) {
            Logger.debug?.('LibraryStage: mixes fetch skipped', e);
            return [];
        }
    }

    _rebuildWithLocalData(allSongs) {
        if (!this.slides.length) {
            this.slides = this._buildSlides({ allSongs, mixes: [], insights: null });
            this.activeIndex = 0;
            this._renderTrack();
            this._updateSlidePosition({ animate: false, resetTimer: true });
        }
    }

    /** Render live Friend Activity (online status + currently playing song). */
    async renderFriendsActivity() {
        if (!this.friendsListEl) return;

        const chat = window.chatModule;
        let entries = [];

        if (chat?.conversations && chat.conversations.size > 0) {
            entries = [...chat.conversations.values()].map((c) => ({
                friend: c.friend,
                presence: c.presence || null,
            }));
        } else {
            if (!Array.isArray(this._fallbackFriends)) {
                const res = await useFriendsService().friends().catch(() => null);
                this._fallbackFriends = res && !res.error && Array.isArray(res.value?.friends)
                    ? res.value.friends
                    : [];
            }
            entries = this._fallbackFriends.map((f) => ({
                friend: f,
                presence: chat?.conversations?.get(f.id)?.presence || null,
            }));
        }

        const onlineEntries = entries.filter((e) => e.presence?.online);
        const onlineCount = onlineEntries.length;
        if (this.friendsOnlineEl) {
            if (onlineCount > 0) {
                this.friendsOnlineEl.textContent = t('{count} online', { count: onlineCount });
                this.friendsOnlineEl.classList.remove('hidden');
            } else {
                this.friendsOnlineEl.textContent = '';
                this.friendsOnlineEl.classList.add('hidden');
            }
        }

        if (!onlineCount) {
            const emptyKey = 'empty';
            if (this._lastFriendsKey === emptyKey) return;
            this._lastFriendsKey = emptyKey;
            this.friendsListEl.innerHTML = `
                <div class="library-friends-empty">
                    <span class="library-friends-face" aria-hidden="true">:(</span>
                    <span class="library-friends-empty-text">${esc(t('No friends online'))}</span>
                </div>`;
            return;
        }

        // Prioritize: Listening now -> Online (alphabetical within each group)
        const sorted = [...onlineEntries].sort((a, b) => {
            const aList = a.presence?.listening ? 0 : 1;
            const bList = b.presence?.listening ? 0 : 1;
            if (aList !== bList) return aList - bList;
            return (a.friend?.username || '').localeCompare(b.friend?.username || '');
        }).slice(0, 3);

        const friendsKey = sorted.map(({ friend, presence }) => {
            const song = presence?.listening;
            return `${friend?.id}|${friend?.username}|${presence?.online ? 1 : 0}|${song?.song_id ?? song?.id ?? ''}|${song?.title ?? ''}|${song?.cover_path ?? ''}`;
        }).join(';');
        if (this._lastFriendsKey === friendsKey) return;
        this._lastFriendsKey = friendsKey;

        const libSongs = this.app.librarySongs || this.app.songs || [];
        const libSongIds = new Set(libSongs.map((s) => String(s.id)));

        this.friendsListEl.innerHTML = sorted.map(({ friend, presence }) => {
            const name = friend?.username || '?';
            const initial = name.trim().slice(0, 1).toUpperCase();
            const isOnline = Boolean(presence?.online);
            const song = isOnline ? presence?.listening : null;
            const songId = song?.song_id ?? song?.id ?? null;
            const playable = songId != null && libSongIds.has(String(songId));

            const statusText = song
                ? `${song.title || t('A song')}${song.artist ? ` · ${song.artist}` : ''}`
                : (isOnline ? t('Online') : t('Offline'));

            let trackHtml = '';
            if (song) {
                const cov = song.cover_path
                    ? `<img src="/api/music/cover/${encodeURIComponent(song.cover_path)}?w=128" alt="" width="36" height="36" loading="lazy" decoding="async">`
                    : `<span class="library-friend-nocover">${ICON_NOTE}</span>`;
                trackHtml = playable
                    ? `<button type="button" class="library-friend-track is-playable" data-play-friend-song="${esc(songId)}" title="${esc(t('Play {title}', { title: song.title || '' }))}" aria-label="${esc(t('Play {title}', { title: song.title || '' }))}">${cov}<span class="library-friend-play">${ICON_PLAY}</span></button>`
                    : `<span class="library-friend-track">${cov}</span>`;
            }

            return `
                <div class="library-friend-row${song ? ' is-listening' : ''}${isOnline ? ' is-online' : ''}" role="button" tabindex="0" data-friend-id="${friend.id}">
                    <span class="library-friend-avatar">
                        <span>${esc(initial)}</span>
                        <span class="library-friend-dot${isOnline ? ' online' : ''}" aria-hidden="true"></span>
                    </span>
                    <span class="library-friend-info">
                        <span class="library-friend-name-row">
                            <span class="library-friend-name">${esc(name)}</span>
                            ${song ? '<span class="library-friend-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : ''}
                        </span>
                        <span class="library-friend-status">${esc(statusText)}</span>
                    </span>
                    ${trackHtml}
                </div>`;
        }).join('');
    }

    /** Re-render personal home shelves (called when playlists or library update). */
    refreshCuratedShelves() {
        const allSongs = this.app.librarySongs || this.app.songs || [];
        if (!allSongs.length) return;
        this._renderCuratedShelves(allSongs);
        this.renderFriendsActivity();
        this._updateVisibility(useContext().get('current-view-type') === 'library');
    }

    _buildOnRepeatSongs(allSongs, { shuffleFresh = false } = {}) {
        if (!shuffleFresh && Array.isArray(this.customPicks) && this.customPicks.length) {
            return this.customPicks;
        }

        const byId = new Map(allSongs.map((s) => [s.id, s]));
        const seen = new Set();
        const picked = [];

        if (shuffleFresh) {
            // Mix top played + recent + random library songs for a genuinely fresh set
            const topIds = new Set((this.insights?.top_songs || []).map((x) => x.id));
            const topPool = (this.insights?.top_songs || [])
                .map((x) => ({ song: byId.get(x.id), playCount: x.play_count || 0 }))
                .filter((x) => x.song);
            const restPool = shuffleArray(allSongs.filter((s) => !topIds.has(s.id)))
                .map((song) => ({ song, playCount: 0 }));
            const blended = shuffleArray([...shuffleArray(topPool).slice(0, 8), ...restPool.slice(0, 12)]);
            for (const item of blended) {
                if (seen.has(item.song.id)) continue;
                seen.add(item.song.id);
                picked.push(item);
                if (picked.length >= 12) break;
            }
            this.customPicks = picked;
            return picked;
        }

        const topSongs = this.insights?.top_songs || [];
        for (const entry of topSongs) {
            const full = entry.id != null ? byId.get(entry.id) : null;
            if (!full || seen.has(full.id)) continue;
            seen.add(full.id);
            picked.push({ song: full, playCount: entry.play_count || 0 });
            if (picked.length >= 12) break;
        }

        if (picked.length < 6 && this.recentSongs.length) {
            for (const entry of this.recentSongs) {
                const id = entry.id ?? entry.song_id;
                const full = id != null ? byId.get(id) : null;
                if (!full || seen.has(full.id)) continue;
                seen.add(full.id);
                picked.push({ song: full, playCount: 0 });
                if (picked.length >= 12) break;
            }
        }

        return picked;
    }

    _buildHomePlaylists() {
        const list = Array.isArray(this.app.playlists) ? this.app.playlists : [];
        if (!list.length) return [];
        const liked = list.find((p) => (p.name || '').toLowerCase() === 'liked music');
        const others = list.filter((p) => (p.name || '').toLowerCase() !== 'liked music');
        return [...others, ...(liked ? [liked] : [])];
    }

    _playlistCoverHtml(pl, eager = false) {
        if (pl.cover_path) {
            return `<img src="/api/music/cover/${encodeURIComponent(pl.cover_path)}?w=360" alt="" width="172" height="172" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;
        }
        const isLiked = (pl.name || '').toLowerCase() === 'liked music';
        const iconId = pl.icon || (isLiked ? 'like' : 'music-note');
        const icon = PLAYLIST_ICONS[iconId] || PLAYLIST_ICONS['music-note'];
        const iconName = playlistIconName(iconId);
        return `<span class="library-shelf-nocover"><svg data-icon="${iconName}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${icon.path}"/></svg></span>`;
    }

    _renderCuratedShelves(allSongs = this.app.librarySongs || this.app.songs || [], { shuffleFresh = false, force = false } = {}) {
        if (!this.curatedShelvesEl) return;

        const playlists = this._buildHomePlaylists();
        const onRepeat = this._buildOnRepeatSongs(allSongs, { shuffleFresh });

        const plKey = playlists.map((p) => `${p.id}:${p.name}:${p.song_count}:${p.cover_path || ''}:${p.icon || ''}`).join('|');
        const repKey = onRepeat.map((x) => `${x.song.id}:${this.app.coverOverride?.[x.song.id] || x.song.cover_path || ''}:${this.app.coverVersion?.[x.song.id] || ''}`).join('|');
        const curatedKey = `${plKey}#${repKey}#${this.customPicks ? 1 : 0}`;
        if (!force && !shuffleFresh && this._lastCuratedKey === curatedKey) {
            return;
        }
        this._lastCuratedKey = curatedKey;
        this._repeatSongs = onRepeat.map((x) => x.song);

        this._cleanupCuratedShelves();

        const blocks = [];

        // 1. Your Playlists — unified borderless cover-first horizontal shelf
        if (playlists.length) {
            blocks.push(`
                <section class="library-section" data-shelf="playlists">
                    <div class="section-header-row">
                        <h2 data-part="shelf-title" class="section-heading">${esc(t('Your Playlists'))}</h2>
                    </div>
                    <div class="horizontal-scroll-container">
                        <div class="horizontal-scroll-content">
                            ${playlists.map((pl, idx) => {
                                const name = playlistDisplayName(pl.name);
                                const sub = typeof pl.song_count === 'number' && pl.song_count > 0
                                    ? t('{count} songs', { count: pl.song_count })
                                    : (pl.shared ? t('Shared playlist') : t('Playlist'));
                                return `
                                    <div class="library-shelf-card" role="button" tabindex="0" data-playlist-id="${pl.id}" aria-label="${esc(name)}">
                                        <div class="library-shelf-art">
                                            ${this._playlistCoverHtml(pl, idx < 6)}
                                            <div class="library-shelf-overlay">
                                                <button type="button" class="library-shelf-play" data-play-playlist="${pl.id}" aria-label="${esc(t('Play {title}', { title: name }))}">${ICON_PLAY}</button>
                                            </div>
                                        </div>
                                        <div class="library-shelf-info">
                                            <div class="library-shelf-title">${esc(name)}</div>
                                            <div class="library-shelf-sub">${esc(sub)}</div>
                                        </div>
                                    </div>`;
                            }).join('')}
                        </div>
                    </div>
                </section>
            `);
        }

        // 2. On Repeat / Quick Picks — unified .song-card-horizontal (supports right-click, 3-dots & playing state)
        if (onRepeat.length >= 3) {
            const isShuffled = Boolean(this.customPicks);
            const hasPlays = !isShuffled && onRepeat.some((x) => x.playCount > 0);
            const playingId = this.app._playingSongId ?? (
                window.player?.audio && !window.player.audio.paused
                    ? window.player?.currentSong?.id
                    : null
            );
            blocks.push(`
                <section class="library-section" data-shelf="repeat">
                    <div class="section-header-row">
                        <h2 data-part="shelf-title" class="section-heading">${esc(hasPlays ? t('On Repeat') : t('Quick Picks'))}</h2>
                        <button type="button" class="library-shelf-refresh" data-refresh-picks title="${esc(t('Refresh'))}" aria-label="${esc(t('Refresh'))}">${ICON_REFRESH}</button>
                    </div>
                    <div class="horizontal-scroll-container">
                        <div class="horizontal-scroll-content">
                            ${onRepeat.map((item, idx) => {
                                const s = item.song;
                                const src = coverSrc(s.cover_path, this.app.coverOverride, this.app.coverVersion, s.id, 360);
                                const coverHtml = src
                                    ? `<img src="${esc(src)}" alt="" width="172" height="172" loading="${idx < 6 ? 'eager' : 'lazy'}" decoding="async" onerror="window.Utils.handleCoverError(this)">`
                                    : ICON_NOTE;
                                const artistNames = Utils.splitArtists(s.artist || 'Unknown Artist');
                                const artistLinksHtml = artistNames
                                    .map((name) => `<span class="song-artist-link" data-artist="${esc(name)}">${esc(name)}</span>`)
                                    .join(', ');
                                const isPlaying = playingId != null && String(s.id) === String(playingId);
                                return `
                                    <div class="song-card-horizontal${isPlaying ? ' playing' : ''}" role="button" tabindex="0" data-repeat-index="${idx}" data-id="${s.id}" aria-label="${esc(t('Play {title} by {artist}', { title: s.title, artist: s.artist || t('Unknown Artist') }))}">
                                        <button class="song-menu-btn" type="button" aria-label="${esc(t('More actions for {title}', { title: s.title }))}" data-song-id="${s.id}" data-song-title="${esc(s.title)}" data-song-artist="${esc(s.artist || '')}">${ICON_MORE}</button>
                                        <div class="song-artwork">
                                            ${coverHtml}
                                            <div class="song-artwork-overlay">
                                                <div class="play-btn-overlay">${ICON_PLAY}</div>
                                            </div>
                                        </div>
                                        <div class="song-info">
                                            <div class="song-title">${esc(s.title)}</div>
                                            <div class="song-artist">${artistLinksHtml}</div>
                                        </div>
                                    </div>`;
                            }).join('')}
                        </div>
                    </div>
                </section>
            `);
        }

        if (!blocks.length) {
            this.curatedShelvesEl.innerHTML = '';
            this.curatedShelvesEl.classList.add('hidden');
            return;
        }

        this.curatedShelvesEl.innerHTML = blocks.join('');

        // Wire horizontal scroll edge arrows + drag panning on every shelf
        this.curatedShelvesEl.querySelectorAll('.horizontal-scroll-container').forEach((el) => {
            wireHorizontalShelf(el);
        });
    }

    _buildSlides({ allSongs, mixes, insights }) {
        const slides = [];
        const recentSection = (this.app.librarySections || []).find((s) => s.id === 'recently-added');
        const recentSongs = recentSection?.songs?.length ? recentSection.songs : allSongs.slice(0, 12);

        // 1. Live Listen Together session (only when active/invited)
        const liveSession = window.listenModule?.session;
        if (liveSession && liveSession.status === 'live' && liveSession.song) {
            const hostName = liveSession.host?.username || t('Friend');
            slides.push({
                id: 'listen-live',
                category: t('Friends · Listen Together'),
                title: t('{user} is listening to {title}', {
                    user: hostName,
                    title: liveSession.song.album || liveSession.song.title,
                }),
                subtitle: `${liveSession.song.artist || ''}${liveSession.song.title ? ` · ${liveSession.song.title}` : ''}`,
                ctaLabel: liveSession.state === 'invited' ? t('Join session') : t('Open Friends'),
                ctaIcon: 'arrow',
                covers: liveSession.song.cover_path ? [coverSrc(liveSession.song.cover_path, {}, {}, null, 512)] : [],
                onAction: () => {
                    if (liveSession.state === 'invited' && window.listenModule?.join) {
                        window.listenModule.join(liveSession.id);
                    } else {
                        this.app.switchToFriendsView?.();
                    }
                },
            });
        }

        // 2. Smart Mix / Supermix
        if (Array.isArray(mixes) && mixes.length) {
            const heroMix = mixes.find((m) => m.kind === 'supermix') || mixes[0];
            if (heroMix && Array.isArray(heroMix.songs) && heroMix.songs.length) {
                const rawCovers = (heroMix.covers || []).slice(0, 4).map((c) => coverSrc(c, {}, {}, null, 360)).filter(Boolean);
                const fallbackCover = rawCovers.length
                    ? rawCovers
                    : [coverSrc(heroMix.songs[0]?.cover_path || heroMix.songs[0]?.cover_url, {}, {}, null, 512)].filter(Boolean);
                slides.push({
                    id: `mix-${heroMix.id}`,
                    category: t('Smart Mix · Made for you'),
                    title: t(heroMix.title || 'Supermix'),
                    subtitle: heroMix.subtitle
                        ? `${heroMix.subtitle} · ${t('{count} songs', { count: heroMix.songs.length })}`
                        : t('{count} songs picked from your listening', { count: heroMix.songs.length }),
                    ctaLabel: t('Play mix'),
                    ctaIcon: 'play',
                    covers: fallbackCover,
                    onAction: () => {
                        if (window.player) {
                            window.player.playSong(0, [...heroMix.songs], {
                                type: 'smartmix',
                                id: heroMix.id,
                                endless: true,
                            });
                        }
                    },
                });
            }
        }

        // 3. Recently Added spotlight
        if (recentSongs.length) {
            const lead = recentSongs[0];
            const albumName = lead.album && lead.album !== 'Unknown Album' ? lead.album : lead.title;
            const recentCovers = [];
            const seenCov = new Set();
            for (const s of recentSongs) {
                const src = coverSrc(s.cover_path, this.app.coverOverride, this.app.coverVersion, s.id, 512);
                if (src && !seenCov.has(src)) {
                    seenCov.add(src);
                    recentCovers.push(src);
                    if (recentCovers.length >= 1) break;
                }
            }
            slides.push({
                id: 'recently-added',
                category: t('Recently Added'),
                title: recentSongs.length > 1
                    ? t('{title} & {count} more in your library', { title: albumName, count: recentSongs.length - 1 })
                    : albumName,
                subtitle: `${lead.artist || t('Unknown Artist')} · ${t('Ready to play from your library')}`,
                ctaLabel: t('Play recent'),
                ctaIcon: 'play',
                covers: recentCovers,
                onAction: () => {
                    if (window.player && recentSongs.length) {
                        window.player.playSong(0, [...recentSongs], { type: 'library', id: null });
                    }
                },
            });
        }

        // 4. Insights / Listening summary (only when user has listens)
        const ov = insights?.overview;
        const totalPlays = ov?.plays ?? ov?.total_plays ?? 0;
        const totalSec = ov?.seconds ?? ov?.total_seconds ?? 0;
        if (totalPlays > 0 && slides.length < MAX_SLIDES) {
            const hours = Math.max(0.1, Math.round((totalSec / 3600) * 10) / 10);
            const streakDays = insights?.streak?.current ?? insights?.streak?.days ?? 0;
            const topArtist = insights?.tops?.artists?.[0]?.name || insights?.top_artists?.[0]?.name || insights?.top_artists?.[0]?.artist || '';
            const topSong = insights?.tops?.songs?.[0] || insights?.top_songs?.[0] || null;
            const matchingSong = topSong?.id
                ? allSongs.find((s) => s.id === topSong.id)
                : (topArtist ? allSongs.find((s) => (s.artist || '').toLowerCase().includes(topArtist.toLowerCase())) : null);
            const cov = coverSrc(
                topSong?.cover_path || matchingSong?.cover_path,
                this.app.coverOverride,
                this.app.coverVersion,
                matchingSong?.id,
                512
            );

            const parts = [t('{hours}h listened', { hours })];
            if (streakDays <= 1 && totalPlays > 0) {
                // Title already states total plays when there is no streak
            } else if (totalPlays > 0) {
                parts.push(t('{plays} plays across your library', { plays: totalPlays }));
            }
            if (topArtist) parts.push(t('Top artist: {artist}', { artist: topArtist }));

            slides.push({
                id: 'insights',
                category: t('Insights'),
                title: streakDays > 1
                    ? t('{days}-day listening streak', { days: streakDays })
                    : t('{plays} plays across your library', { plays: totalPlays }),
                subtitle: parts.join(' · '),
                ctaLabel: t('View Insights'),
                ctaIcon: 'arrow',
                covers: cov ? [cov] : [],
                onAction: () => {
                    window.insightsView?.open?.() || this.app.navigateTo?.('/insights');
                },
            });
        }

        // 5. Fallback Favorites slide if very few slides exist
        if (slides.length < 2 && this.likedIds && this.likedIds.size > 0) {
            const likedSongs = allSongs.filter((s) => this.likedIds.has(s.id));
            if (likedSongs.length) {
                const cov = coverSrc(likedSongs[0].cover_path, this.app.coverOverride, this.app.coverVersion, likedSongs[0].id, 512);
                slides.push({
                    id: 'favorites',
                    category: t('Favorites'),
                    title: t('{count} liked songs ready to play', { count: likedSongs.length }),
                    subtitle: likedSongs.slice(0, 3).map((s) => s.artist).filter(Boolean).join(', '),
                    ctaLabel: t('Play favorites'),
                    ctaIcon: 'play',
                    covers: cov ? [cov] : [],
                    onAction: () => {
                        if (window.player) {
                            window.player.playSong(0, [...likedSongs], { type: 'library', id: null });
                        }
                    },
                });
            }
        }

        return slides.slice(0, MAX_SLIDES);
    }

    _renderTrack() {
        if (!this.trackEl) return false;

        const slidesKey = this.slides
            .map((s) => `${s.id}|${s.title}|${s.subtitle}|${(s.covers || []).join(',')}`)
            .join(';;');
        if (this._lastSlidesKey === slidesKey) return false;
        this._lastSlidesKey = slidesKey;

        this.trackEl.innerHTML = this.slides.map((slide, idx) => {
            const covers = slide.covers || [];
            const isActive = idx === this.activeIndex;
            const loadAttrs = isActive
                ? 'loading="eager" fetchpriority="high" decoding="async"'
                : 'loading="lazy" fetchpriority="low" decoding="async"';
            let mediaHtml;
            if (covers.length >= 4) {
                mediaHtml = `<div class="library-spotlight-mosaic">${covers.slice(0, 4).map((src) => `<img src="${esc(src)}" alt="" width="92" height="92" ${loadAttrs}>`).join('')}</div>`;
            } else if (covers.length >= 1) {
                mediaHtml = `<img src="${esc(covers[0])}" alt="" width="184" height="184" ${loadAttrs}>`;
            } else {
                mediaHtml = `<div class="library-spotlight-placeholder">${ICON_NOTE}</div>`;
            }

            const isArrow = slide.ctaIcon === 'arrow';
            const ctaInner = isArrow
                ? `<span>${esc(slide.ctaLabel || t('Open'))}</span>${ICON_ARROW}`
                : `${ICON_PLAY}<span>${esc(slide.ctaLabel || t('Play'))}</span>`;

            return `
                <article class="library-spotlight-slide" data-slide-index="${idx}" aria-hidden="${isActive ? 'false' : 'true'}">
                    <div class="library-spotlight-copy">
                        <div class="library-spotlight-meta">
                            <span class="library-spotlight-category">${esc(slide.category || '')}</span>
                        </div>
                        <div class="library-spotlight-body">
                            <h2 class="library-spotlight-title">${esc(slide.title || '')}</h2>
                            <p class="library-spotlight-subtitle">${esc(slide.subtitle || '')}</p>
                        </div>
                        <div class="library-spotlight-foot">
                            <button type="button" class="library-spotlight-cta" data-slide-index="${idx}" tabindex="${isActive ? '0' : '-1'}">${ctaInner}</button>
                        </div>
                    </div>
                    <div class="library-spotlight-media" aria-hidden="true">${mediaHtml}</div>
                </article>`;
        }).join('');
        return true;
    }

    _updateSlidePosition({ animate = true, resetTimer = true } = {}) {
        if (!this.trackEl || !this.slides.length) return;

        if (this._slideResetRaf) {
            cancelAnimationFrame(this._slideResetRaf);
            this._slideResetRaf = 0;
        }

        const useAnim = animate && this._hasRenderedSlide && !prefersReducedMotion();
        this.trackEl.classList.toggle('no-transition', !useAnim);
        this.trackEl.style.setProperty('--slide-index', String(this.activeIndex));

        if (!useAnim) {
            // Re-enable transitions on the next frame without forcing a synchronous reflow.
            this._slideResetRaf = requestAnimationFrame(() => {
                this._slideResetRaf = 0;
                this.trackEl?.classList.remove('no-transition');
            });
        }

        this.trackEl.querySelectorAll('.library-spotlight-slide').forEach((el, idx) => {
            const isActive = idx === this.activeIndex;
            el.setAttribute('aria-hidden', String(!isActive));
            const cta = el.querySelector('.library-spotlight-cta');
            if (cta) cta.tabIndex = isActive ? 0 : -1;
        });

        const multi = this.slides.length > 1;
        this.prevBtn?.classList.toggle('hidden', !multi);
        this.nextBtn?.classList.toggle('hidden', !multi);

        this._hasRenderedSlide = true;

        if (resetTimer) {
            this._remainingMs = SLIDE_INTERVAL_MS;
            this._restartProgress();
        }
    }

    goTo(index) {
        if (this.slides.length <= 1) return;
        this.activeIndex = ((index % this.slides.length) + this.slides.length) % this.slides.length;
        this._updateSlidePosition({ animate: true, resetTimer: true });
        if (this._isVisible && !this._paused) {
            this._scheduleNextAdvance(SLIDE_INTERVAL_MS);
        } else {
            this._stopTimer();
        }
    }

    step(delta) {
        this.goTo(this.activeIndex + delta);
    }

    _setPaused(paused) {
        if (this._paused === paused) return;
        this._paused = paused;
        this.spotlightEl?.classList.toggle('is-paused', paused);
        if (paused) {
            this._pauseTimerPreservingProgress();
        } else if (this._isVisible) {
            this._resumeTimer();
        }
    }

    _restartProgress() {
        if (!this.progressEl) return;
        if (this._progressRaf) {
            cancelAnimationFrame(this._progressRaf);
            this._progressRaf = 0;
        }
        const animate = this._isVisible && this.slides.length > 1 && !prefersReducedMotion();
        this.progressEl.classList.remove('is-running');
        this.progressEl.style.setProperty('--stage-duration', `${SLIDE_INTERVAL_MS}ms`);
        if (animate) {
            // Restart CSS keyframe on the next animation frame without a synchronous layout flush.
            this._progressRaf = requestAnimationFrame(() => {
                this._progressRaf = requestAnimationFrame(() => {
                    this._progressRaf = 0;
                    if (this._isVisible && this.slides.length > 1 && !prefersReducedMotion()) {
                        this.progressEl?.classList.add('is-running');
                    }
                });
            });
        }
    }

    _scheduleNextAdvance(delayMs) {
        this._stopTimer();
        if (!this._isVisible || this._paused || this.slides.length <= 1 || document.hidden || prefersReducedMotion()) {
            return;
        }
        const safeDelay = Math.max(250, delayMs);
        this._remainingMs = safeDelay;
        this._startedAt = performance.now();
        this._timer = window.setTimeout(() => {
            this._timer = null;
            if (!this._isVisible || this._paused || document.hidden) return;
            this.activeIndex = (this.activeIndex + 1) % this.slides.length;
            this._updateSlidePosition({ animate: true, resetTimer: true });
            this._scheduleNextAdvance(SLIDE_INTERVAL_MS);
        }, safeDelay);
    }

    _pauseTimerPreservingProgress() {
        if (this._timer) {
            const elapsed = performance.now() - this._startedAt;
            this._remainingMs = Math.max(250, this._remainingMs - elapsed);
            this._stopTimer();
        }
    }

    _resumeTimer() {
        if (!this._isVisible || this._paused || this.slides.length <= 1 || document.hidden || prefersReducedMotion()) {
            return;
        }
        if (this.progressEl && !this.progressEl.classList.contains('is-running')) {
            this._remainingMs = SLIDE_INTERVAL_MS;
            this._restartProgress();
        }
        this._scheduleNextAdvance(this._remainingMs);
    }

    _startTimer() {
        this._remainingMs = SLIDE_INTERVAL_MS;
        this._restartProgress();
        this._scheduleNextAdvance(SLIDE_INTERVAL_MS);
    }

    _stopTimer() {
        if (this._timer) {
            clearTimeout(this._timer);
            this._timer = null;
        }
    }

    _updateVisibility(isLibrary) {
        const hasSongs = (this.app.librarySongs || this.app.songs || []).length > 0;
        const showStage = Boolean(isLibrary && hasSongs && !this._searchActive && this.slides.length > 0);
        const wasVisible = this._isVisible;
        this._isVisible = showStage;

        this.stageEl?.classList.toggle('hidden', !showStage);
        this.filterTabsEl?.classList.toggle('hidden', !isLibrary);
        if (isLibrary) {
            this._positionFilterIndicator(false);
        }
        const showCurated = Boolean(
            isLibrary &&
            this.activeFilter === 'all' &&
            !this._searchActive &&
            this.curatedShelvesEl &&
            this.curatedShelvesEl.children.length > 0
        );
        this.curatedShelvesEl?.classList.toggle('hidden', !showCurated);

        if (showStage) {
            if (!wasVisible) {
                this._startTimer();
            } else if (!this._paused && !this._timer) {
                this._resumeTimer();
            }
        } else {
            this._stopTimer();
        }
    }

    // --------------------------------------------------------- Filter

    _syncFilterButtons(animate = true) {
        this.filterTabsEl?.querySelectorAll('.library-filter-tab').forEach((btn) => {
            const active = btn.dataset.filter === this.activeFilter;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', String(active));
        });
        this._positionFilterIndicator(animate);
    }

    async setFilter(filter) {
        if (useContext().get('current-view-type') !== 'library') return;
        if (filter === this.activeFilter) return;

        this.activeFilter = filter;
        this._syncFilterButtons(true);
        this._updateVisibility(true);

        const baseSongs = this.app.librarySongs || [];
        const baseSections = this.app.librarySections || [];

        if (filter === 'all') {
            this.app.songs = [...baseSongs];
            this.app.sections = this.app._cloneSections
                ? this.app._cloneSections(baseSections)
                : baseSections.map((s) => ({ ...s, songs: [...(s.songs || [])] }));
            this.app.filteredSongs = [...this.app.songs];
            if (this.app.currentSort && this.app.currentSort !== 'default') {
                this.app.applySortFilter(this.app.currentSort);
            } else {
                this.app.renderSections();
            }
            this.app.updateStats();
            return;
        }

        if (filter === 'recent') {
            const recentSec = baseSections.find((s) => s.id === 'recently-added');
            const recentSongs = recentSec?.songs?.length ? [...recentSec.songs] : baseSongs.slice(0, 20);
            this.app.songs = recentSongs;
            this.app.filteredSongs = [...recentSongs];
            this.app.sections = [{
                id: 'all-songs',
                title: 'Recently Added',
                type: 'grid',
                songs: recentSongs,
            }];
            this.app.renderSections();
            this.app.updateStats();
            return;
        }

        if (filter === 'favorites') {
            if (!this.likedIds) {
                const res = await useRatingService().getLikedIds().catch(() => null);
                if (res && !res.error && Array.isArray(res.value?.song_ids)) {
                    this.likedIds = new Set(res.value.song_ids);
                } else {
                    this.likedIds = new Set();
                }
            }
            const favSongs = baseSongs.filter((s) => this.likedIds.has(s.id));
            this.app.songs = favSongs;
            this.app.filteredSongs = [...favSongs];
            this.app.sections = [{
                id: 'all-songs',
                title: 'Favorites',
                type: 'grid',
                songs: favSongs,
            }];
            if (!favSongs.length) {
                this.app._libraryDomReusable = false;
                const grid = document.getElementById('songs-grid');
                const list = document.getElementById('songs-list');
                list?.classList.add('hidden');
                if (grid) {
                    grid.classList.remove('hidden');
                    grid.innerHTML = `<div class="library-filter-empty">${esc(t('No liked songs yet. Like songs while listening to find them here.'))}</div>`;
                }
            } else {
                this.app.renderSections();
            }
            this.app.updateStats();
        }
    }
}
