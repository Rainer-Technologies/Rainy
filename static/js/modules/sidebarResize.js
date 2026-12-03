/**
 * Sidebar Resizer — lets desktop users drag the lateral navigation bar's edge
 * to resize it (or snap-collapse/expand), double-click to reset to the theme's
 * default width, or adjust with keyboard arrows when focused.
 */

export const STORAGE_KEY = 'sidebarWidth';
export const MIN_WIDTH = 160;
export const MAX_WIDTH = 480;
export const MAX_VIEWPORT_RATIO = 0.45;
export const COLLAPSE_THRESHOLD = 116;
export const EXPAND_THRESHOLD = 136;
export const KEY_STEP = 16;
export const KEY_STEP_LARGE = 32;
const DRAG_MOVE_THRESHOLD = 2;

export class SidebarResizer {
    /**
     * @param {object} options
     * @param {HTMLElement|null} options.sidebar
     * @param {HTMLElement|null} options.resizer
     * @param {() => boolean} options.isMobileViewport
     * @param {(collapsed: boolean) => void} options.onCollapseChange
     * @param {Window} [options.win]
     * @param {Document} [options.doc]
     * @param {Storage|null} [options.storage]
     */
    constructor({
        sidebar,
        resizer,
        isMobileViewport,
        onCollapseChange,
        win = window,
        doc = document,
        storage = undefined,
    }) {
        this.sidebar = sidebar;
        this.resizer = resizer;
        this.isMobileViewport = isMobileViewport;
        this.onCollapseChange = onCollapseChange;
        this.win = win;
        this.doc = doc;
        this.storage = storage !== undefined ? storage : this._resolveStorage();

        this._savedWidth = this._readSavedWidth();
        this._drag = null;

        this._onPointerDown = (e) => this._handlePointerDown(e);
        this._onPointerMove = (e) => this._handlePointerMove(e);
        this._onPointerUp = (e) => this._handlePointerEnd(e, false);
        this._onPointerCancel = (e) => this._handlePointerEnd(e, true);
        this._onDoubleClick = () => this.reset();
        this._onKeyDown = (e) => this._handleKeyDown(e);
    }

    _resolveStorage() {
        try {
            return this.win?.localStorage ?? null;
        } catch {
            return null;
        }
    }

    _readSavedWidth() {
        try {
            const raw = this.storage?.getItem(STORAGE_KEY);
            if (raw == null || raw === '') return null;
            const parsed = Number.parseFloat(raw);
            if (!Number.isFinite(parsed) || parsed <= 0) return null;
            return Math.round(parsed);
        } catch {
            return null;
        }
    }

    _writeSavedWidth(width) {
        this._savedWidth = width;
        try {
            if (width == null) {
                this.storage?.removeItem(STORAGE_KEY);
            } else {
                this.storage?.setItem(STORAGE_KEY, String(width));
            }
        } catch {
            // Ignore storage quota or private-mode errors
        }
    }

    getMaxWidth() {
        const vw = this.win?.innerWidth || 1280;
        const viewportCap = Math.floor(vw * MAX_VIEWPORT_RATIO);
        return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, viewportCap));
    }

    clampWidth(width) {
        return Math.round(Math.min(this.getMaxWidth(), Math.max(MIN_WIDTH, width)));
    }

    init() {
        this.sync();
        if (!this.resizer) return;
        this.resizer.addEventListener('pointerdown', this._onPointerDown);
        this.resizer.addEventListener('dblclick', this._onDoubleClick);
        this.resizer.addEventListener('keydown', this._onKeyDown);
    }

    destroy() {
        this._teardownDrag();
        if (!this.resizer) return;
        this.resizer.removeEventListener('pointerdown', this._onPointerDown);
        this.resizer.removeEventListener('dblclick', this._onDoubleClick);
        this.resizer.removeEventListener('keydown', this._onKeyDown);
    }

    /** Apply (or clear) the custom sidebar width for the current viewport and collapsed state. */
    sync() {
        if (!this.sidebar) return;
        const isMobile = this.isMobileViewport();
        const isCollapsed = this.sidebar.classList.contains('collapsed');

        if (isMobile || isCollapsed) {
            this.sidebar.style.width = '';
        } else if (this._drag?.moved && this._drag.lastExpandedWidth != null) {
            this.sidebar.style.width = `${this.clampWidth(this._drag.lastExpandedWidth)}px`;
        } else if (this._savedWidth == null) {
            this.sidebar.style.width = '';
        } else {
            this.sidebar.style.width = `${this.clampWidth(this._savedWidth)}px`;
        }

        this._updateAria();
    }

    /** Reset sidebar width to the active theme's default and expand if collapsed. */
    reset() {
        if (!this.sidebar || this.isMobileViewport()) return;
        this._writeSavedWidth(null);
        if (this.sidebar.classList.contains('collapsed')) {
            this.onCollapseChange(false);
        }
        this.sidebar.style.width = '';
        this._updateAria();
    }

    _currentRenderedWidth() {
        if (!this.sidebar) return 220;
        const rectWidth = this.sidebar.getBoundingClientRect?.().width;
        if (Number.isFinite(rectWidth) && rectWidth > 0) return Math.round(rectWidth);
        if (this.sidebar.classList.contains('collapsed')) return 72;
        if (this._savedWidth != null) return this.clampWidth(this._savedWidth);
        return 220;
    }

    _updateAria(explicitValue = null) {
        if (!this.resizer) return;
        const max = this.getMaxWidth();
        const now = explicitValue != null ? explicitValue : this._currentRenderedWidth();
        this.resizer.setAttribute('aria-valuemin', String(MIN_WIDTH));
        this.resizer.setAttribute('aria-valuemax', String(max));
        this.resizer.setAttribute('aria-valuenow', String(Math.round(now)));
    }

    _handlePointerDown(e) {
        if (!this.sidebar || !this.resizer || this.isMobileViewport()) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        e.preventDefault();
        try {
            this.resizer.setPointerCapture?.(e.pointerId);
        } catch {
            // Synthetic events or unsupported environments may reject pointer capture
        }

        const startCollapsed = this.sidebar.classList.contains('collapsed');
        const startWidth = this._currentRenderedWidth();
        this._drag = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startWidth,
            startCollapsed,
            lastExpandedWidth: startCollapsed ? this._savedWidth : startWidth,
            moved: false,
        };

        this.sidebar.classList.add('resizing');
        this.resizer.classList.add('active');
        this.doc?.body?.classList.add('sidebar-resizing');

        this.win.addEventListener('pointermove', this._onPointerMove);
        this.win.addEventListener('pointerup', this._onPointerUp);
        this.win.addEventListener('pointercancel', this._onPointerCancel);
    }

    _handlePointerMove(e) {
        if (!this._drag || !this.sidebar) return;
        if (e.pointerId != null && this._drag.pointerId != null && e.pointerId !== this._drag.pointerId) {
            return;
        }

        const deltaX = e.clientX - this._drag.startX;
        if (!this._drag.moved && Math.abs(deltaX) > DRAG_MOVE_THRESHOLD) {
            this._drag.moved = true;
        }
        if (!this._drag.moved) return;

        const rawWidth = this._drag.startWidth + deltaX;
        const isCollapsed = this.sidebar.classList.contains('collapsed');

        if (!isCollapsed && rawWidth < COLLAPSE_THRESHOLD) {
            this.onCollapseChange(true);
            this.sidebar.style.width = '';
            this._updateAria(72);
        } else if (isCollapsed && rawWidth >= EXPAND_THRESHOLD) {
            this.onCollapseChange(false);
            const nextWidth = this.clampWidth(rawWidth);
            this.sidebar.style.width = `${nextWidth}px`;
            this._drag.lastExpandedWidth = nextWidth;
            this._updateAria(nextWidth);
        } else if (!isCollapsed) {
            const nextWidth = this.clampWidth(rawWidth);
            this.sidebar.style.width = `${nextWidth}px`;
            this._drag.lastExpandedWidth = nextWidth;
            this._updateAria(nextWidth);
        }
    }

    _handlePointerEnd(e, cancelled) {
        if (!this._drag) return;
        if (e?.pointerId != null && this._drag.pointerId != null && e.pointerId !== this._drag.pointerId) {
            return;
        }

        const drag = this._drag;
        this._teardownDrag();

        if (cancelled) {
            if (this.sidebar && this.sidebar.classList.contains('collapsed') !== drag.startCollapsed) {
                this.onCollapseChange(drag.startCollapsed);
            }
            this.sync();
            return;
        }

        if (drag.moved && this.sidebar && !this.sidebar.classList.contains('collapsed')) {
            if (drag.lastExpandedWidth != null) {
                this._writeSavedWidth(this.clampWidth(drag.lastExpandedWidth));
            }
        }
        this.sync();
    }

    _teardownDrag() {
        const drag = this._drag;
        this._drag = null;

        if (drag && drag.pointerId != null) {
            try {
                this.resizer?.releasePointerCapture?.(drag.pointerId);
            } catch {
                // Ignore if capture was already released
            }
        }

        this.sidebar?.classList.remove('resizing');
        this.resizer?.classList.remove('active');
        this.doc?.body?.classList.remove('sidebar-resizing');

        this.win?.removeEventListener('pointermove', this._onPointerMove);
        this.win?.removeEventListener('pointerup', this._onPointerUp);
        this.win?.removeEventListener('pointercancel', this._onPointerCancel);
    }

    _handleKeyDown(e) {
        if (!this.sidebar || this.isMobileViewport()) return;

        const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
        const isCollapsed = this.sidebar.classList.contains('collapsed');

        if (e.key === 'ArrowRight') {
            e.preventDefault();
            if (isCollapsed) {
                this.onCollapseChange(false);
                const base = this._savedWidth != null ? this._savedWidth : MIN_WIDTH;
                const next = this.clampWidth(base);
                this._writeSavedWidth(next);
            } else {
                const next = this.clampWidth(this._currentRenderedWidth() + step);
                this._writeSavedWidth(next);
            }
            this.sync();
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            if (isCollapsed) return;
            const next = this.clampWidth(this._currentRenderedWidth() - step);
            this._writeSavedWidth(next);
            this.sync();
        } else if (e.key === 'Home') {
            e.preventDefault();
            if (isCollapsed) this.onCollapseChange(false);
            this._writeSavedWidth(MIN_WIDTH);
            this.sync();
        } else if (e.key === 'End') {
            e.preventDefault();
            if (isCollapsed) this.onCollapseChange(false);
            this._writeSavedWidth(this.getMaxWidth());
            this.sync();
        } else if (e.key === 'Enter' || e.key === '0') {
            e.preventDefault();
            this.reset();
        }
    }
}
