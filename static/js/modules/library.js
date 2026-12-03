/**
 * Rainy Music Player - Library Module
 * Handles library rendering and song display
 */
import { t } from '../i18n/index.js';

// Section titles come from the server in English ("Recently Added", ...).
const sectionTitle = (section, escapeHtml) => escapeHtml(t(section.title || ''));

export const Library = {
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
     */
    renderSections(container, sections, songs, escapeHtml, formatDuration, currentSort, coverOverrides = {}, coverVersions = {}) {
        container.innerHTML = '';

        let html = '';
        for (const section of sections) {
            if (section.type === 'horizontal') {
                html += this.renderHorizontalSection(section, songs, escapeHtml, coverOverrides, coverVersions);
            } else {
                html += this.renderGridSection(section, escapeHtml, formatDuration, currentSort, coverOverrides, coverVersions);
            }
        }

        container.innerHTML = html;
    },

    /**
     * Render horizontal scrolling section
     */
    renderHorizontalSection(section, allSongs, escapeHtml, coverOverrides = {}, coverVersions = {}) {
        const songsHtml = section.songs.map((song) => {
            const overridePath = coverOverrides[song.id] || song.cover_path;
            const bust = coverVersions[song.id] ? `?t=${coverVersions[song.id]}` : '';
            const coverHtml = overridePath
                ? `<img src="/api/music/cover/${encodeURIComponent(overridePath)}${bust}" alt="Cover" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                : `<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;

            const globalIndex = allSongs.findIndex(s => s.id === song.id);

            const _split = (window.Utils && window.Utils.splitArtists) ? window.Utils.splitArtists : (raw) => { const seen=new Set(); const out=[]; for(const p of String(raw||'Unknown Artist').split(',')){const n=p.trim(); if(!n)continue; const k=n.toLowerCase(); if(!seen.has(k)){seen.add(k); out.push(n);} } return out.length?out:['Unknown Artist']; };
            const artistNames = _split(song.artist || 'Unknown Artist');
            const artistLinksHtml = artistNames.map(name => `<span class="song-artist-link" data-artist="${escapeHtml(name)}">${escapeHtml(name)}</span>`).join(', ');

            return `
            <div class="song-card-horizontal fade-in" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${globalIndex}" data-id="${song.id}">
                <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                    <svg data-icon="more-vert" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
                    </svg>
                </button>
                <div class="song-artwork">
                    ${coverHtml}
                    <div class="song-artwork-overlay">
                        <div class="play-btn-overlay">
                            <svg data-icon="play" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                <path d="M8 5v14l11-7z"/>
                            </svg>
                        </div>
                    </div>
                </div>
                <div class="song-info">
                    <div class="song-title">${escapeHtml(song.title)}</div>
                    <div class="song-artist">${artistLinksHtml}</div>
                </div>
            </div>
            `;}).join('');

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
    renderGridSection(section, escapeHtml, formatDuration, currentSort, coverOverrides = {}, coverVersions = {}) {
            const songsHtml = section.songs.map((song, index) => {
            const overridePath = coverOverrides[song.id] || song.cover_path;
            const bust = coverVersions[song.id] ? `?t=${coverVersions[song.id]}` : '';
            const coverHtml = overridePath
                ? `<img src="/api/music/cover/${encodeURIComponent(overridePath)}${bust}" alt="Cover" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                : `<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;

            const _split2 = (window.Utils && window.Utils.splitArtists) ? window.Utils.splitArtists : (raw) => { const seen=new Set(); const out=[]; for(const p of String(raw||'Unknown Artist').split(',')){const n=p.trim(); if(!n)continue; const k=n.toLowerCase(); if(!seen.has(k)){seen.add(k); out.push(n);} } return out.length?out:['Unknown Artist']; };
            const artistNames = _split2(song.artist || 'Unknown Artist');
            const artistLinksHtml = artistNames.map(name => `<span class="song-artist-link" data-artist="${escapeHtml(name)}">${escapeHtml(name)}</span>`).join(', ');

            return `
            <div class="song-card fade-in" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${index}" data-id="${song.id}">
                <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                    <svg data-icon="more-vert" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
                    </svg>
                </button>
                <div class="song-artwork">
                    ${coverHtml}
                    <div class="song-artwork-overlay">
                        <div class="play-btn-overlay">
                            <svg data-icon="play" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                <path d="M8 5v14l11-7z"/>
                            </svg>
                        </div>
                    </div>
                </div>
                <div class="song-info">
                    <div class="song-title">${escapeHtml(song.title)}</div>
                    <div class="song-artist">${artistLinksHtml}</div>
                    <div class="song-duration">${formatDuration(song.duration)}</div>
                </div>
            </div>
            `;}).join('');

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
     */
    renderListView(container, songs, escapeHtml, formatDuration, coverOverrides = {}, coverVersions = {}) {
        const html = songs.map((song, index) => {
            const overridePath = coverOverrides[song.id] || song.cover_path;
            const bust = coverVersions[song.id] ? `?t=${coverVersions[song.id]}` : '';
            const coverHtml = overridePath
                ? `<img src="/api/music/cover/${encodeURIComponent(overridePath)}${bust}" alt="Cover" loading="lazy" onerror="window.Utils.handleCoverError(this)">`
                : `<svg data-icon="music-note" viewBox="0 0 24 24"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;

            const _split3 = (window.Utils && window.Utils.splitArtists) ? window.Utils.splitArtists : (raw) => { const seen=new Set(); const out=[]; for(const p of String(raw||'Unknown Artist').split(',')){const n=p.trim(); if(!n)continue; const k=n.toLowerCase(); if(!seen.has(k)){seen.add(k); out.push(n);} } return out.length?out:['Unknown Artist']; };
            const artistNames = _split3(song.artist || 'Unknown Artist');
            const artistLinksHtml = artistNames.map(name => `<span class="song-artist-link" data-artist="${escapeHtml(name)}">${escapeHtml(name)}</span>`).join(', ');

            return `
            <div class="song-row fade-in" role="button" tabindex="0" aria-label="${escapeHtml(t('Play {title} by {artist}', { title: song.title, artist: song.artist }))}" data-index="${index}" data-id="${song.id}">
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
                <button class="song-menu-btn" type="button" aria-label="${escapeHtml(t('More actions for {title}', { title: song.title }))}" data-song-id="${song.id}" data-song-title="${escapeHtml(song.title)}" data-song-artist="${escapeHtml(song.artist)}">
                    <svg data-icon="more-vert" viewBox="0 0 24 24"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>
                </button>
            </div>
            `;
        }).join('');

        container.innerHTML = html;
    }
};
