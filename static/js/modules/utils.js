/**
 * Rainy Music Player - Utilities Module
 * Common helper functions used across the application
 */
import { t } from '../i18n/index.js';

export const Utils = {
    /**
     * Format duration in seconds to mm:ss
     * @param {number} seconds - Duration in seconds
     * @returns {string} - Formatted time string
     */
    formatDuration(seconds) {
        if (!seconds) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    },

    /**
     * Format a large number of seconds as a compact human-readable duration
     * (e.g. "45s", "12m", "1h 45m", "3d 4h"). Best for aggregate totals like
     * total listening time, where a clock-style mm:ss is misleading.
     * @param {number} seconds - Duration in seconds
     * @returns {string} - Human-friendly duration string
     */
    formatHumanDuration(seconds) {
        const s = Math.max(0, Math.floor(Number(seconds) || 0));
        if (s < 60) return `${s}s`;
        const days = Math.floor(s / 86400);
        const hours = Math.floor((s % 86400) / 3600);
        const mins = Math.floor((s % 3600) / 60);
        if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
        if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
        return `${mins}m`;
    },

    /**
     * Escape HTML to prevent XSS
     * @param {string} text - Text to escape
     * @returns {string} - Escaped HTML string
     */
    escapeHtml(text) {
        if (!text) return '';
        // Quotes are escaped too: this output is interpolated into quoted
        // HTML attributes (title="…", data-username="…") as well as text.
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    /**
     * Show a toast notification
     * @param {string} message - Toast message; English source strings (and
     *   server error messages) are translated here, so callers pass them as-is
     * @param {string} type - 'success', 'error' or 'info'
     * @param {number} duration - Duration in ms
     */
    showToast(message, type = 'success', duration = 3000) {
        const container = document.getElementById('toast-container');
        if (!container) return;

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;

        const icons = {
            success: '<svg data-icon="check" viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
            error: '<svg data-icon="error" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>',
            info: '<svg data-icon="info" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>',
        };
        const icon = icons[type] || icons.error;

        toast.innerHTML = `${icon}<span class="toast-message">${this.escapeHtml(t(message))}</span>`;
        container.appendChild(toast);

        // Auto-dismiss
        setTimeout(() => {
            toast.classList.add('hiding');
            setTimeout(() => toast.remove(), 300);
        }, duration);
    },

    /**
     * Deduplicate a comma-separated artist string (case-insensitive, preserve first casing).
     * Also useful for splitting raw artist strings into unique names.
     * @param {string} raw
     * @returns {string}
     */
    dedupeArtists(raw) {
        if (!raw || !String(raw).trim()) return 'Unknown Artist';
        const seen = new Set();
        const out = [];
        for (const part of String(raw).split(',')) {
            const name = part.trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(name);
            }
        }
        return out.length ? out.join(', ') : 'Unknown Artist';
    },

    /**
     * Split a comma-separated artist string into deduplicated names.
     * @param {string} raw
     * @returns {string[]}
     */
    splitArtists(raw) {
        if (!raw || !String(raw).trim()) return ['Unknown Artist'];
        const seen = new Set();
        const out = [];
        for (const part of String(raw).split(',')) {
            const name = part.trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(name);
            }
        }
        return out.length ? out : ['Unknown Artist'];
    },

    /**
     * Handle cover image loading errors with retry and fallback
     * @param {HTMLImageElement} img - The image element that failed to load
     */
    handleCoverError(img) {
        if (!img) return;

        const createFallback = () => {
            const div = document.createElement('div');
            div.innerHTML = `
                <svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" class="cover-placeholder">
                    <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
                </svg>
            `;
            return div.querySelector('svg');
        };

        const retries = parseInt(img.dataset.retries || '0');

        if (retries < 3) {
            img.dataset.retries = retries + 1;
            img.style.display = 'none';

            let placeholder = null;
            if (img.nextElementSibling && img.nextElementSibling.classList.contains('cover-placeholder')) {
                placeholder = img.nextElementSibling;
            } else {
                placeholder = createFallback();
                if (placeholder && img.parentNode) {
                    img.parentNode.insertBefore(placeholder, img.nextSibling);
                }
            }

            img.onload = () => {
                img.style.display = '';
                if (placeholder) placeholder.remove();
                img.onload = null;
            };

            setTimeout(() => {
                if (!img.isConnected) return;
                const src = img.src.split('?')[0];
                img.src = `${src}?retry=${Date.now()}`;
            }, 1000 * (retries + 1));
            return;
        }

        // Final failure: Replace with SVG permanently
        if (img.parentNode) {
            const svgElement = createFallback();
            if (svgElement) {
                if (img.nextElementSibling && img.nextElementSibling.classList.contains('cover-placeholder')) {
                    img.nextElementSibling.remove();
                }
                img.parentNode.replaceChild(svgElement, img);
            }
        }
    }
};

// Make available globally for onerror handlers
window.Utils = Utils;
