/**
 * Rainy Music Player - Library Module
 * Handles library rendering and song display with progressive batching
 * so large libraries stay smooth and responsive.
 */
import { t } from '../i18n/index.js';

// Section titles come from the server in English ("Recently Added", ...).
const sectionTitle = (section, escapeHtml) => escapeHtml(t(section.title || ''));

const INITIAL_GRID_BATCH = 48;
const NEXT_GRID_BATCH = 60;
const INITIAL_LIST_BATCH = 60;
const NEXT_LIST_BATCH = 80;
const EAGER_HORIZONTAL_CARDS = 6;
const EAGER_GRID_CARDS = 12;

const ICON_NOTE = '<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>';
const ICON_MORE = '<svg data-icon="more-vert" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>';
const ICON_PLAY = '<svg data-icon="play" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M8 5v14l11-7z"/></svg>';
const ICON_DOWNLOAD = '<svg data-icon="cloud-download" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/></svg>';

/** A downloaded song's cover may come from IndexedDB as a blob URL. */
function coverUrlFor(coverUrls, songId) {
    if (!coverUrls) return null;
    if (typeof coverUrls.get === 'function') return coverUrls.get(Number(songId)) || coverUrls.get(String(songId)) || null;
    return coverUrls[songId] || coverUrls[String(songId)] || null;
}

export function downloadedBadgeHtml(escapeHtml) {
    const label = escapeHtml(t('Downloaded'));
    return `<span class="song-downloaded-badge" title="${label}" aria-label="${label}">${ICON_DOWNLOAD}</span>`;
}

// Track active progressive-render controllers per container so re-renders
// immediately tear down stale IntersectionObservers.
const activeStreamCleanups = new WeakMap();

function stopProgressiveRender(container) {
    if (!container) return;
    const cleanup = activeStreamCleanups.get(container);
    if (cleanup) {
        cleanup();
        activeStreamCleanups.delete(container);
    }
}

function splitArtistNames(raw) {
    if (typeof window !== 'undefined' && window.Utils?.splitArtists) {
        return window.Utils.splitArtists(raw);
    }
    const seen = new Set();
    const out = [];
    for (const p of String(raw || 'Unknown Artist').split(',')) {
        const n = p.trim();
        if (!n) continue;
        const k = n.toLowerCase();
        if (!seen.has(k)) {
            seen.add(k);
            out.push(n);
        }
    }
    return out.length ? out : ['Unknown Artist'];
}

function buildCoverThumbUrl(overridePath, version, width) {
    const params = [];
    if (width) params.push(`w=${width}`);
    if (version) params.push(`t=${encodeURIComponent(version)}`);
    const query = params.length ? `?${params.join('&')}` : '';
    return `/api/music/cover/${encodeURIComponent(overridePath)}${query}`;
}

function renderArtistLinks(rawArtist, escapeHtml) {
    const names = splitArtistNames(rawArtist || 'Unknown Artist');
    return names
        .map((name) => `<span class="song-artist-link" data-artist="${escapeHtml(name)}">${escapeHtml(name)}</span>`)
        .join(', ');
}

function renderCoverImg(overridePath, version, { width, displaySize, eager = false, coverUrl = null }) {
    if (coverUrl) {
        const loading = eager ? 'eager' : 'lazy';
        return `<img src="${coverUrl}" alt="" width="${displaySize}" height="${displaySize}" loading="${loading}" decoding="async">`;
    }
    if (!overridePath) return ICON_NOTE;
    const src = buildCoverThumbUrl(overridePath, version, width);
    const loading = eager ? 'eager' : 'lazy';
    return `<img src="${src}" alt="" width="${displaySize}" height="${displaySize}" loading="${loading}" decoding="async" onerror="window.Utils.handleCoverError(this)">`;
}

function renderHorizontalCardHtml(song, globalIndex, escapeHtml, coverOverrides, coverVersions, { eager = false, playingId = null, downloadedIds = null, coverUrls = null } = {}) {
    const overridePath = coverOverrides[song.id] || song.cover_path;
    const coverHtml = renderCoverImg(overridePath, coverVersions[song.id], {
        width: 360,
        displaySize: 172,
        eager,
        coverUrl: coverUrlFor(coverUrls, song.id),
    });
    const artistLinksHtml = renderArtistLinks(song.artist, escapeHtml);
    const isPlaying = playingId != null && String(song.id) === String(playingId);
    const isDownloaded = downloadedIds?.has(Number(song.id)) || downloadedIds?.has(String(song.id));

    return `
        <div class="song-card-horizontal${isPlaying ? ' playing' : ''}${isDownloaded ? ' downloaded' : ''}" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${globalIndex}" data-id="${song.id}">
            <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                ${ICON_MORE}
            </button>
            <div class="song-artwork">
                ${coverHtml}
                ${isDownloaded ? downloadedBadgeHtml(escapeHtml) : ''}
                <div class="song-artwork-overlay">
                    <div class="play-btn-overlay">${ICON_PLAY}</div>
                </div>
            </div>
            <div class="song-info">
                <div class="song-title">${escapeHtml(song.title)}</div>
                <div class="song-artist">${artistLinksHtml}</div>
            </div>
        </div>`;
}

function renderGridCardHtml(song, index, escapeHtml, formatDuration, coverOverrides, coverVersions, { eager = false, playingId = null, downloadedIds = null, coverUrls = null } = {}) {
    const overridePath = coverOverrides[song.id] || song.cover_path;
    const coverHtml = renderCoverImg(overridePath, coverVersions[song.id], {
        width: 360,
        displaySize: 172,
        eager,
        coverUrl: coverUrlFor(coverUrls, song.id),
    });
    const artistLinksHtml = renderArtistLinks(song.artist, escapeHtml);
    const isPlaying = playingId != null && String(song.id) === String(playingId);
    const isDownloaded = downloadedIds?.has(Number(song.id)) || downloadedIds?.has(String(song.id));

    return `
        <div class="song-card${isPlaying ? ' playing' : ''}${isDownloaded ? ' downloaded' : ''}" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${index}" data-id="${song.id}">
            <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                ${ICON_MORE}
            </button>
            <div class="song-artwork">
                ${coverHtml}
                ${isDownloaded ? downloadedBadgeHtml(escapeHtml) : ''}
                <div class="song-artwork-overlay">
                    <div class="play-btn-overlay">${ICON_PLAY}</div>
                </div>
            </div>
            <div class="song-info">
                <div class="song-title">${escapeHtml(song.title)}</div>
                <div class="song-artist">${artistLinksHtml}</div>
                <div class="song-duration">${formatDuration(song.duration)}</div>
            </div>
        </div>`;
}

function renderListRowHtml(song, index, escapeHtml, formatDuration, coverOverrides, coverVersions, { eager = false, playingId = null, downloadedIds = null, coverUrls = null } = {}) {
    const overridePath = coverOverrides[song.id] || song.cover_path;
    const coverHtml = renderCoverImg(overridePath, coverVersions[song.id], {
        width: 128,
        displaySize: 48,
        eager,
        coverUrl: coverUrlFor(coverUrls, song.id),
    });
    const artistLinksHtml = renderArtistLinks(song.artist, escapeHtml);
    const isPlaying = playingId != null && String(song.id) === String(playingId);
    const isDownloaded = downloadedIds?.has(Number(song.id)) || downloadedIds?.has(String(song.id));

    return `
        <div class="song-row${isPlaying ? ' playing' : ''}${isDownloaded ? ' downloaded' : ''}" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${index}" data-id="${song.id}">
            <span class="song-row-number">${index + 1}</span>
            <div class="song-row-main">
                <div class="song-row-artwork">${coverHtml}</div>
                <div class="song-row-info">
                    <div class="song-row-title">${escapeHtml(song.title)}</div>
                    <div class="song-row-artist">${artistLinksHtml}</div>
                </div>
            </div>
            <span class="song-row-album">${escapeHtml(song.album || '')}</span>
            <span class="song-row-duration">${formatDuration(song.duration)}</span>
            ${isDownloaded ? downloadedBadgeHtml(escapeHtml) : ''}
            <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                ${ICON_MORE}
            </button>
        </div>`;
}

/**
 * Progressively append remaining items into `targetEl` as `sentinelParent`
 * approaches the scroll viewport. Keeps initial paint fast (<16ms) even for
 * multi-thousand-song libraries while feeling completely seamless on scroll.
 */
function attachProgressiveStream({
    ownerContainer,
    targetEl,
    sentinelParent,
    items,
    startIndex,
    batchSize,
    renderItem,
}) {
    if (startIndex >= items.length) return;
    if (typeof document === 'undefined' || typeof IntersectionObserver === 'undefined') {
        // Non-browser / fallback environment: render the rest directly.
        let html = '';
        for (let i = startIndex; i < items.length; i++) {
            html += renderItem(items[i], i);
        }
        targetEl.insertAdjacentHTML('beforeend', html);
        return;
    }

    const sentinel = document.createElement('div');
    sentinel.className = 'library-scroll-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
    sentinelParent.appendChild(sentinel);

    let cursor = startIndex;
    let cancelled = false;
    let rafId = 0;

    const scrollRoot = document.getElementById('app-main') || null;

    const cleanup = () => {
        cancelled = true;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        observer.disconnect();
        sentinel.remove();
    };

    const appendNextBatch = () => {
        if (cancelled) return;
        const end = Math.min(cursor + batchSize, items.length);
        let html = '';
        for (let i = cursor; i < end; i++) {
            html += renderItem(items[i], i);
        }
        cursor = end;
        targetEl.insertAdjacentHTML('beforeend', html);

        if (cursor >= items.length) {
            cleanup();
            if (activeStreamCleanups.get(ownerContainer) === cleanup) {
                activeStreamCleanups.delete(ownerContainer);
            }
            return;
        }

        // If user dragged the scrollbar rapidly past the sentinel, schedule
        // another check next frame so batches stream without stalling.
        if (!rafId) {
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                if (cancelled) return;
                const rootBottom = scrollRoot
                    ? scrollRoot.getBoundingClientRect().bottom
                    : window.innerHeight;
                if (sentinel.getBoundingClientRect().top <= rootBottom + 900) {
                    appendNextBatch();
                }
            });
        }
    };

    const observer = new IntersectionObserver(
        (entries) => {
            if (cancelled) return;
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    appendNextBatch();
                    break;
                }
            }
        },
        { root: scrollRoot, rootMargin: '900px 0px' }
    );

    observer.observe(sentinel);

    const prevCleanup = activeStreamCleanups.get(ownerContainer);
    if (prevCleanup) {
        activeStreamCleanups.set(ownerContainer, () => {
            prevCleanup();
            cleanup();
        });
    } else {
        activeStreamCleanups.set(ownerContainer, cleanup);
    }
}

export const Library = {
    INITIAL_GRID_BATCH,
    NEXT_GRID_BATCH,
    INITIAL_LIST_BATCH,
    NEXT_LIST_BATCH,

    /** Cancel any pending progressive-rendering streams for a container. */
    cancelProgressiveRender(container) {
        stopProgressiveRender(container);
    },

    /**
     * Render library sections (horizontal and grid)
     * @param {HTMLElement} container - Container element
     * @param {array} sections - Array of section objects
     * @param {array} songs - All songs for index lookup
     * @param {function} escapeHtml - HTML escape function
     * @param {function} formatDuration - Duration format function
     * @param {string} currentSort - Current sort value
     * @param {object} coverOverrides - Optional cover overrides
     * @param {object} coverVersions - Optional cover versions
     * @param {object} [options] - Rendering options ({ progressive, playingId, getPlayingId })
     */
    renderSections(
        container,
        sections,
        songs,
        escapeHtml,
        formatDuration,
        currentSort,
        coverOverrides = {},
        coverVersions = {},
        options = {}
    ) {
        stopProgressiveRender(container);

        const progressive = options.progressive !== false;
        const getPlayingId = typeof options.getPlayingId === 'function'
            ? options.getPlayingId
            : () => options.playingId ?? null;
        const playingId = getPlayingId();

        // Build O(1) lookup map once instead of O(M * N) findIndex inside loops.
        const indexById = new Map();
        for (let i = 0; i < songs.length; i++) {
            indexById.set(songs[i].id, i);
        }

        const pendingStreams = [];
        let html = '';

        for (const section of sections) {
            if (section.type === 'horizontal') {
                html += this.renderHorizontalSection(
                    section,
                    songs,
                    escapeHtml,
                    coverOverrides,
                    coverVersions,
                    { indexById, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                );
            } else {
                const limit = progressive && section.songs.length > INITIAL_GRID_BATCH
                    ? INITIAL_GRID_BATCH
                    : section.songs.length;
                html += this.renderGridSection(
                    section,
                    escapeHtml,
                    formatDuration,
                    currentSort,
                    coverOverrides,
                    coverVersions,
                    { limit, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                );
                if (limit < section.songs.length) {
                    pendingStreams.push({ section, startIndex: limit });
                }
            }
        }

        container.innerHTML = html;

        for (const stream of pendingStreams) {
            const sectionEl = container.querySelector(
                `.library-section[data-section-id="${stream.section.id}"]`
            );
            const gridEl = sectionEl?.querySelector('.songs-grid-section');
            if (!sectionEl || !gridEl) continue;
            attachProgressiveStream({
                ownerContainer: container,
                targetEl: gridEl,
                sentinelParent: sectionEl,
                items: stream.section.songs,
                startIndex: stream.startIndex,
                batchSize: NEXT_GRID_BATCH,
                renderItem: (song, index) => renderGridCardHtml(
                    song,
                    index,
                    escapeHtml,
                    formatDuration,
                    coverOverrides,
                    coverVersions,
                    { eager: false, playingId: getPlayingId(), downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                ),
            });
        }
    },

    /**
     * Re-render only the cards inside an existing grid section (e.g. when sorting
     * All Songs), leaving horizontal shelves and section headers untouched.
     */
    renderGridSectionCardsInPlace(
        ownerContainer,
        sectionEl,
        songs,
        escapeHtml,
        formatDuration,
        coverOverrides = {},
        coverVersions = {},
        options = {}
    ) {
        const gridEl = sectionEl?.querySelector('.songs-grid-section');
        if (!gridEl) return false;

        stopProgressiveRender(ownerContainer);

        const progressive = options.progressive !== false;
        const getPlayingId = typeof options.getPlayingId === 'function'
            ? options.getPlayingId
            : () => options.playingId ?? null;
        const playingId = getPlayingId();
        const limit = progressive && songs.length > INITIAL_GRID_BATCH
            ? INITIAL_GRID_BATCH
            : songs.length;

        let html = '';
        for (let i = 0; i < limit; i++) {
            html += renderGridCardHtml(
                songs[i],
                i,
                escapeHtml,
                formatDuration,
                coverOverrides,
                coverVersions,
                { eager: i < EAGER_GRID_CARDS, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
            );
        }
        gridEl.innerHTML = html;

        if (limit < songs.length) {
            attachProgressiveStream({
                ownerContainer,
                targetEl: gridEl,
                sentinelParent: sectionEl,
                items: songs,
                startIndex: limit,
                batchSize: NEXT_GRID_BATCH,
                renderItem: (song, index) => renderGridCardHtml(
                    song,
                    index,
                    escapeHtml,
                    formatDuration,
                    coverOverrides,
                    coverVersions,
                    { eager: false, playingId: getPlayingId(), downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                ),
            });
        }
        return true;
    },

    /**
     * Render horizontal scrolling section
     */
    renderHorizontalSection(
        section,
        allSongs,
        escapeHtml,
        coverOverrides = {},
        coverVersions = {},
        options = {}
    ) {
        let indexById = options.indexById;
        if (!indexById) {
            indexById = new Map();
            for (let i = 0; i < allSongs.length; i++) {
                indexById.set(allSongs[i].id, i);
            }
        }
        const playingId = options.playingId ?? null;

        const songsHtml = section.songs
            .map((song, idx) => {
                const globalIndex = indexById.has(song.id) ? indexById.get(song.id) : -1;
                return renderHorizontalCardHtml(
                    song,
                    globalIndex,
                    escapeHtml,
                    coverOverrides,
                    coverVersions,
                    { eager: idx < EAGER_HORIZONTAL_CARDS, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                );
            })
            .join('');

        return `
        <div class="library-section" data-section-id="${section.id}">
            <h2 data-part="shelf-title" class="section-heading">${sectionTitle(section, escapeHtml)}</h2>
            <div class="horizontal-scroll-container">
                <div class="horizontal-scroll-content">
                    ${songsHtml}
                </div>
            </div>
        </div>
        `;
    },

    /**
     * Render grid section
     */
    renderGridSection(
        section,
        escapeHtml,
        formatDuration,
        currentSort,
        coverOverrides = {},
        coverVersions = {},
        options = {}
    ) {
        const limit = typeof options.limit === 'number'
            ? Math.min(options.limit, section.songs.length)
            : section.songs.length;
        const playingId = options.playingId ?? null;

        const parts = [];
        for (let index = 0; index < limit; index++) {
            parts.push(
                renderGridCardHtml(
                    section.songs[index],
                    index,
                    escapeHtml,
                    formatDuration,
                    coverOverrides,
                    coverVersions,
                    { eager: index < EAGER_GRID_CARDS, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                )
            );
        }
        const songsHtml = parts.join('');

        const sortOptions = [
            { value: 'default', label: t('Default Order') },
            { value: 'title-asc', label: t('Title (A-Z)') },
            { value: 'title-desc', label: t('Title (Z-A)') },
        ];
        const activeSortOption = sortOptions.find((o) => o.value === currentSort) || sortOptions[0];

        const sortFilterHtml = section.id === 'all-songs' ? `
            <div class="section-header-row">
                <h2 data-part="shelf-title" class="section-heading">${sectionTitle(section, escapeHtml)}</h2>
                <div class="section-sort" id="library-sort-dropdown">
                    <select id="sort-select" class="sort-select" tabindex="-1" aria-hidden="true">
                        ${sortOptions.map((o) => `<option value="${o.value}" ${currentSort === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                    </select>
                    <button type="button" class="sort-trigger" id="sort-trigger" aria-haspopup="listbox" aria-expanded="false">
                        <svg data-icon="sort" class="sort-trigger-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z"/>
                        </svg>
                        <span class="sort-trigger-label">${escapeHtml(activeSortOption.label)}</span>
                        <svg data-icon="expand-more" class="sort-trigger-chevron" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M7 10l5 5 5-5z"/>
                        </svg>
                    </button>
                    <div class="sort-menu hidden" id="sort-menu" role="listbox" aria-label="${escapeHtml(t('Default Order'))}">
                        ${sortOptions.map((o) => {
                            const selected = currentSort === o.value;
                            return `
                            <button type="button" class="sort-option${selected ? ' active' : ''}" role="option" aria-selected="${selected}" data-value="${o.value}">
                                <span>${escapeHtml(o.label)}</span>
                                <svg data-icon="check" class="sort-option-check" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                    <path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
                                </svg>
                            </button>`;
                        }).join('')}
                    </div>
                </div>
            </div>
        ` : `<h2 data-part="shelf-title" class="section-heading">${sectionTitle(section, escapeHtml)}</h2>`;

        return `
        <div class="library-section" data-section-id="${section.id}">
            ${sortFilterHtml}
            <div class="songs-grid-section">
                ${songsHtml}
            </div>
        </div>
        `;
    },

    /**
     * Render list view
     * @param {HTMLElement} container - List container
     * @param {array} songs - Songs to render
     * @param {function} escapeHtml - HTML escape function
     * @param {function} formatDuration - Duration format function
     * @param {object} coverOverrides - Optional cover overrides
     * @param {object} coverVersions - Optional cover versions
     * @param {object} [options] - Rendering options ({ progressive, playingId, getPlayingId })
     */
    renderListView(
        container,
        songs,
        escapeHtml,
        formatDuration,
        coverOverrides = {},
        coverVersions = {},
        options = {}
    ) {
        stopProgressiveRender(container);

        const progressive = options.progressive !== false;
        const getPlayingId = typeof options.getPlayingId === 'function'
            ? options.getPlayingId
            : () => options.playingId ?? null;
        const playingId = getPlayingId();

        const limit = progressive && songs.length > INITIAL_LIST_BATCH
            ? INITIAL_LIST_BATCH
            : songs.length;

        const parts = [];
        for (let index = 0; index < limit; index++) {
            parts.push(
                renderListRowHtml(
                    songs[index],
                    index,
                    escapeHtml,
                    formatDuration,
                    coverOverrides,
                    coverVersions,
                    { eager: index < 15, playingId, downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                )
            );
        }

        container.innerHTML = parts.join('');

        if (limit < songs.length) {
            attachProgressiveStream({
                ownerContainer: container,
                targetEl: container,
                sentinelParent: container.parentElement || container,
                items: songs,
                startIndex: limit,
                batchSize: NEXT_LIST_BATCH,
                renderItem: (song, index) => renderListRowHtml(
                    song,
                    index,
                    escapeHtml,
                    formatDuration,
                    coverOverrides,
                    coverVersions,
                    { eager: false, playingId: getPlayingId(), downloadedIds: options.downloadedIds ?? null, coverUrls: options.coverUrls ?? null }
                ),
            });
        }
    }
};
