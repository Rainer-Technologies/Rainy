/**
 * Rainy Light Show — a choreographed show for the fullscreen player.
 *
 * The engine is the part every environment shares. Per frame:
 *  1. PlaybackClock  — smooth media time from <audio>.currentTime (+ user offset).
 *  2. Source         — ScoreSource (server-analysed song: exact beats, bars,
 *                      sections, hits, drops/silences ahead) or LiveSource
 *                      (real-time guessing while the analysis is pending).
 *  3. Conductor      — intensity, hit pulses, 8-bar phrases, key-derived
 *                      palettes, master dimmer and the flash limiter.
 *  4. Environment    — the kind of show on stage (see environments/index.js).
 *                      It stages that state its own way, lyrics included
 *                      (LyricsTimeline says what is sung when).
 *
 * Public API (used by player.js / songSettingsModal.js):
 *   start(audioEl) · stop() · resume() · loadScript(songId, force) · clearScript(songId)
 *   setTrack(track) · resetStageLyrics()
 *
 * Which environment runs is the `lightshow_environment` preference: the
 * engine follows it live, so Settings and the HUD button only have to save it.
 */
import { Logger } from '../helper/logger.js';
import { getLanguage, t } from '../i18n/index.js';
import { useLightshowService } from '../services/lightshow.js';
import { PlaybackClock } from './clock.js';
import { Score } from './score.js';
import { ScoreSource, LiveSource } from './sources.js';
import { Conductor } from './conductor.js';
import { LyricsTimeline } from './lyricsTimeline.js';
import {
    ENVIRONMENTS, DEFAULT_ENVIRONMENT, environmentIds, environmentText, environmentsLoaded, normalizeEnvironment,
    onEnvironmentsChange, resolveEnvironment,
} from './environments/index.js';
import { EnvironmentStage } from './environments/host.js';
import { clamp, lerp, hexToHue } from './palette.js';
import { loadCoverPalette, getCachedCoverPalette } from './coverPalette.js';
import { HardwareBridgeClient } from './hardwareBridge.js';
import { cssColorToHex } from '../theme/color.js';
// The default environment ships with the engine, so the show starts without a round trip.
import './environments/classic/index.js';

const POLL_MS = 8000;
const QUALITY_SCALE = [1, 0.75, 0.5];
// Low performance mode: fixed render scale (ignores DPR) and a 30 fps cap.
const LOW_SCALE = 0.6;
const LOW_FRAME_MS = 1000 / 30 - 2;
const LOW_POWER_KEY = 'rainy-ls-lowpower';
const SLOW_HINT_AFTER = 10;  // seconds at the lowest auto quality, still slow, before suggesting low power
const SLOW_HINT_KEY = 'rainy-ls-slow-hint';
const ENV_FADE_MS = 600;     // an environment fades out this long before it is unmounted
const ENV_LOAD_MS = 10000;   // an environment that has not loaded and mounted by then is given up on
const ENV_IDLE_UNMOUNT_MS = 15000; // unmount visual environment after being suspended this long
const ENV_MAX_ERRORS = 3;    // frames in a row an environment may throw before it is taken off stage
const ENV_LIST_WAIT = 2;     // seconds the show waits for the list of installed environments before starting without it
const STYLE_VARS_EVERY = 0.1; // seconds between updates of the palette's CSS variables
const HW_BG_INTERVAL_MS = 100; // headless hardware sync cadence when player/tab is minimized
const HW_RAF_STALL_S = 0.35;   // hand off to background timer if rAF stops ticking
const PALETTE_KEYS = ['a', 'b', 'c', 'w', 'deep'];
const MIC_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>';
const ENV_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5 3.5 7v10l8.5 4.5 8.5-4.5V7z"/><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10"/></svg>';
const QUEUE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-3v6l5-3z"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5"/></svg>';
const HUD_BTN = 26;          // px, a HUD button
const HUD_GAP = 4;
const GENRE_NAMES ={ edm: 'EDM', pop: 'Pop', rock: 'Rock', hiphop: 'Hip-hop', latin: 'Latin', chill: 'Chill', orchestral: 'Orchestral' };

export class LightShowEngine {
    /**
     * @param {object} opts
     * @param {HTMLCanvasElement} opts.canvas   2D canvas of the classic environment
     * @param {HTMLElement} opts.backdrop   album-art backdrop (pumped with the sub bass)
     * @param {HTMLElement} opts.container  fullscreen container (visibility + layout mode)
     * @param {() => boolean} opts.isPlaying
     */
    constructor({ canvas, backdrop, container, isPlaying }) {
        this.canvas = canvas;
        this.backdrop = backdrop;
        this.container = container;
        this.isPlaying = isPlaying || (() => false);

        this.active = false;
        this._suspended = false;
        this._idleUnmountTimer = null;
        this._raf = null;
        this._hwBgTimer = null;
        this._visBound = false;
        this._lastVisualFrameAt = 0;
        this._lastTs = 0;
        this.audioEl = null;

        this.clock = new PlaybackClock();
        this.conductor = new Conductor();
        this.lyrics = new LyricsTimeline();
        this.hardware = new HardwareBridgeClient();
        this.live = null;
        this.score = null;
        this.scoreSrc = null;
        this.songId = 0;
        this.track = null;           // { id, title, artist, cover } of the song on stage
        this._coverToken = 0;
        this.status = 'idle';        // idle | loading | synced | analysing | live
        this._loadToken = 0;
        this._pollTimer = null;
        this._scoreCache = new Map();
        this._prefetching = 0;

        this.env = null;             // environment on stage
        this.envId = '';
        this._stage = null;          // its host side (see environments/host.js)
        this._envErrors = 0;
        this._envWanted = '';        // environment on stage or on its way
        this._envToken = 0;
        this._mountAbort = null;     // AbortController for any in-flight env.mount()
        this._envFailed = new Set(); // environments that broke on this device this session
        this._retired = null;        // previous environment, fading out
        this._retireTimer = null;

        this._prefs = { disableLasers: false, showBgBlur: false, reduceFlashing: false, intensity: 'auto', paletteMode: 'key', offset: 0, lowPower: false, environment: DEFAULT_ENVIRONMENT };
        this._prefsAt = -1;

        this._quality = 0;
        this._frameEma = 1 / 60;
        this._qualityTimer = 0;
        this._lowPower = false;
        this._lastFrameAt = 0;
        this._slowFor = 0;

        this._hud = null;
        this._envMenu = null;
        this._envMenuOpen = false;
        this._onEnvMenuOutside = null;
        this._onEnvMenuKey = null;
        this._onEnvMenuResize = null;
        this._lpPrompt = null;
        this._lpPending = false;
        this._lpTimer = null;
        this._hudTimer = null;
        // Stage lyrics are opt-in per queue: off for every new queue, and once
        // switched on they stay on for the songs that follow in that queue.
        this.stageLyrics = false;
        this._onLoadStart = () => this._onTrackChange();
        this._onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.hidden) {
                this._tickHardwareBackground();
            }
        };
        // A package that was updated or reinstalled gets another chance on this device.
        onEnvironmentsChange((ids) => {
            for (const id of ids) this._envFailed.delete(id);
            // The one on stage was removed or switched off on the server: say why the show changes.
            if (this.active && this.env && ids.includes(this.envId) && !ENVIRONMENTS[this.envId]) {
                window.showToast?.(t('{name} is no longer installed on this server. Back to Classic.', { name: this._stage.def.name }), 'info');
            }
            if (this._envMenuOpen) {
                if (this._usableEnvironments().length < 2) this.closeEnvMenu();
                else {
                    this._renderEnvMenu();
                    this._positionEnvMenu();
                }
            }
        });
    }

    // ------------------------------------------------------------------ API

    /** Retarget after a crossfade without restarting the environment/render loop. */
    setAudioElement(audioEl) {
        if (this.audioEl === audioEl) return;
        if (this.audioEl) this.audioEl.removeEventListener('loadstart', this._onLoadStart);
        this.audioEl = audioEl;
        if (audioEl) audioEl.addEventListener('loadstart', this._onLoadStart);
        // The cached analyser belongs to a physical element, not to its role.
        this.live = null;
        this._idle = null;
        this._onTrackChange();
    }

    start(audioEl) {
        if (!this.canvas || !this.container) return;
        this.setAudioElement(audioEl);
        this.active = true;
        this._suspended = false;
        this._clearIdleUnmount();
        this._readAccent();
        this._getPrefs(true);
        this.clock.reset();
        this._lastTs = 0;
        this._lastVisualFrameAt = 0;
        this._startedAt = performance.now() / 1000;
        this.container.classList.add('lightshow-on');
        this._ensureHud();
        this._renderHud(true);
        this.hardware.refresh().then(() => {
            if (this.active) this._syncHwBgLoop();
        });
        // An unanswered low-power offer comes back with the show.
        if (this._lpPending && this._lpPrompt) this._lpPrompt.classList.add('show');
        this._startLoop();
        this._syncHwBgLoop();
    }

    stop() {
        this.active = false;
        this._suspended = false;
        this._clearIdleUnmount();
        clearTimeout(this._hudTimer);
        this._hudTimer = null;
        clearTimeout(this._lpTimer);
        this._lpTimer = null;
        this.closeEnvMenu();
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = null;
        this._stopHwBgLoop();
        this._lastVisualFrameAt = 0;
        this._clearPoll();
        this.hardware.stop();
        this._dropEnvironment();
        this._clearStyleVars();
        if (this.container) this.container.classList.remove('lightshow-on', 'ls-lowpower');
        this._lowPower = false;
        if (this._hud) this._hud.classList.remove('show', 'compact');
        if (this._lpPrompt) this._lpPrompt.classList.remove('show');
    }

    /** Called when the fullscreen player closes while the show stays enabled. */
    suspend() {
        if (!this.active) return;
        this._suspended = true;
        this.closeEnvMenu();
        this._clearPoll();
        // Cancel any in-flight loadScript response so it cannot schedule a poll while suspended.
        this._loadToken++;
        if (this.status === 'loading') this.status = 'idle';
        if (this._raf) {
            cancelAnimationFrame(this._raf);
            this._raf = null;
        }
        // Keep the background hardware timer ONLY when physical lights are enabled.
        this._syncHwBgLoop();
        // Grace period before unmounting the visual environment (frees WebGL/2D VRAM).
        this._clearIdleUnmount();
        this._idleUnmountTimer = setTimeout(() => {
            this._idleUnmountTimer = null;
            if (this.active && this._suspended) {
                this._dropEnvironment();
            }
        }, ENV_IDLE_UNMOUNT_MS);
    }

    /** A new queue started: stage lyrics go back to off until picked again. */
    resetStageLyrics() {
        if (!this.stageLyrics) return;
        this.stageLyrics = false;
        this._tell('dropLyrics');
        this._renderHud(true);
    }

    /** Called when the fullscreen player re-opens while the show is active. */
    resume() {
        if (!this.active) return;
        this._suspended = false;
        this._clearIdleUnmount();
        this._getPrefs(true);
        this.clock.reset();
        this._lastTs = 0;
        if (this.live && this.live.graph) this.live.graph.resume();
        const targetId = this.track ? (this.track.transient ? null : this.track.id) : this.songId;
        if (targetId && (targetId !== this.songId || (!this.score && this.status !== 'live'))) {
            this.loadScript(targetId, this.songId === targetId && !this.score);
        } else if (this.track && !targetId && this.songId) {
            this.clearScript();
        }
        this._renderHud(true);
        this.hardware.refresh().then(() => {
            if (this.active) this._syncHwBgLoop();
        });
        this._startLoop();
        this._syncHwBgLoop();
    }

    /**
     * The song on stage, for environments that show it (cover, title).
     * @param {{ id?: number, title?: string, artist?: string, cover?: string|null }|null} track
     */
    setTrack(track) {
        this.track = track || null;
        const url = this.track && this.track.cover;
        const tok = ++this._coverToken;
        if (!url) {
            this.conductor.coverPalette = null;
        } else {
            const cached = getCachedCoverPalette(url);
            if (cached !== undefined) {
                this.conductor.coverPalette = cached;
            } else {
                this.conductor.coverPalette = null;
                loadCoverPalette(url).then((pal) => {
                    if (tok === this._coverToken) this.conductor.coverPalette = pal;
                });
            }
        }
        this._tell('setTrack', this.track);
    }

    /**
     * Prefetch and cache a song's score (e.g. when a crossfade starts) so
     * switching tracks lands directly in 'synced' without a network dip.
     * @param {number} songId
     */
    async prefetchScript(songId) {
        if (!this.active || this._suspended || !songId || this._scoreCache.has(songId) || this._prefetching === songId) return;
        this._prefetching = songId;
        try {
            const res = await useLightshowService().get(songId);
            const body = res && !res.error ? res.value : null;
            const score = body && body.success ? Score.from(body.lightshow) : null;
            if (score) this._cacheScore(songId, score);
        } catch (e) { /* best-effort prefetch */ } finally {
            if (this._prefetching === songId) this._prefetching = 0;
        }
    }

    /**
     * Load the song's score. Without one the server queues the analysis;
     * the live fallback runs and we poll until the score is ready.
     * @param {number} songId
     * @param {boolean} [force] refetch even if this song is already loaded
     */
    async loadScript(songId, force = false) {
        if (!songId || this._suspended) return;
        if (force) this._scoreCache.delete(songId);
        if (!force && this.songId === songId && (this.score || this.status === 'loading' || this._pollTimer)) return;
        if (!force && this._scoreCache.has(songId)) {
            this.songId = songId;
            this._clearPoll();
            this._loadToken++;
            const cached = this._scoreCache.get(songId);
            this._setScore(cached);
            this._setStatus('synced', true);
            return;
        }
        if (this.songId !== songId) this._setScore(null);
        this.songId = songId;
        this._clearPoll();
        const token = ++this._loadToken;
        if (!this.score) this._setStatus('loading');
        try {
            const res = await useLightshowService().get(songId);
            if (token !== this._loadToken) return;
            const body = res && !res.error ? res.value : null;
            const score = body && body.success ? Score.from(body.lightshow) : null;
            if (score) {
                this._cacheScore(songId, score);
                this._setScore(score);
                this._setStatus('synced', true);
                Logger.log(`LightShow: score loaded (${Math.round(score.tempo)} BPM, ${score.sections.length} sections, ${score.profile.genre}).`);
                return;
            }
            this._setScore(null);
            const pending = !!(body && body.pending);
            this._setStatus(pending ? 'analysing' : 'live');
            if (pending) this._schedulePoll(songId, token);
        } catch (e) {
            if (token === this._loadToken) this._setStatus('live');
            Logger.error('LightShow: failed to load score.', e);
        }
    }

    /** Drop the loaded score (e.g. after removal or switching to a preview track). */
    clearScript(songId = 0) {
        if (songId) this._scoreCache.delete(songId);
        if (songId && this.songId !== songId) return;
        if (this.songId) this._scoreCache.delete(this.songId);
        this._clearPoll();
        this._loadToken++;
        this._setScore(null);
        this.songId = 0;
        if (this.lyrics) this.lyrics.clear();
        this._setStatus('live');
    }

    // ------------------------------------------------------------ internals

    _cacheScore(songId, score) {
        if (!songId || !score) return;
        this._scoreCache.delete(songId);
        this._scoreCache.set(songId, score);
        if (this._scoreCache.size > 4) {
            this._scoreCache.delete(this._scoreCache.keys().next().value);
        }
    }

    _setScore(score) {
        if (score === this.score) return;
        this.score = score;
        this.scoreSrc = score ? new ScoreSource(score) : null;
        if (score) this.conductor.reset();
        this._tell('setScore', score);
    }

    _schedulePoll(songId, token) {
        this._clearPoll();
        if (!this.active || this._suspended) return;
        this._pollTimer = setTimeout(() => {
            this._pollTimer = null;
            if (!this.active || this._suspended || token !== this._loadToken || this.songId !== songId) return;
            this.loadScript(songId, true);
        }, POLL_MS);
    }

    _clearPoll() {
        if (this._pollTimer) clearTimeout(this._pollTimer);
        this._pollTimer = null;
    }

    _onTrackChange() {
        this.clock.reset();
        this.conductor.onTrackChange();
        if (this.live) this.live.onTrackChange(performance.now() / 1000);
        this._tell('onTrackChange');
    }

    _readAccent() {
        try {
            // A theme may give its accent in any CSS syntax: read it as #rrggbb.
            const v = cssColorToHex(getComputedStyle(document.documentElement).getPropertyValue('--accent-primary'));
            if (v) this.conductor.accentHue = hexToHue(v);
        } catch (e) { /* keep previous */ }
    }

    _getPrefs(force = false) {
        const now = performance.now() / 1000;
        if (!force && now - this._prefsAt < 0.5) return this._prefs;
        this._prefsAt = now;
        let p = {};
        try {
            let raw = window.app && window.app.user && window.app.user.preferences;
            if (typeof raw === 'string') raw = JSON.parse(raw);
            p = raw || {};
        } catch (e) { /* ignore */ }
        this._prefs = {
            disableLasers: !!p.disable_lasers,
            showBgBlur: !!p.show_bg_blur,
            reduceFlashing: !!p.lightshow_reduce_flashing,
            intensity: ['auto', 'chill', 'balanced', 'hype'].includes(p.lightshow_intensity) ? p.lightshow_intensity : 'auto',
            paletteMode: ['key', 'cover', 'hybrid'].includes(p.lightshow_palette_mode) ? p.lightshow_palette_mode : 'key',
            offset: clamp(Number(p.lightshow_offset_ms) || 0, -500, 500) / 1000,
            stageLyrics: p.lightshow_lyrics !== false,
            lowPower: readLowPower(),
            environment: normalizeEnvironment(p.lightshow_environment),
        };
        return this._prefs;
    }

    _scoreActive() {
        if (!this.scoreSrc || !this.audioEl) return false;
        const d = this.audioEl.duration;
        return !(d && isFinite(d) && this.score.duration && Math.abs(d - this.score.duration) > 2);
    }

    _liveSource() {
        // While the score request is in flight, idle on a silent clock rather
        // than routing the element through WebAudio for nothing.
        if (!this.live && this.status === 'loading') {
            if (!this._idle) this._idle = new LiveSource(this.audioEl, false);
            return this._idle;
        }
        if (!this.live) this.live = new LiveSource(this.audioEl);
        return this.live;
    }

    // --------------------------------------------------------- environments

    /**
     * Call one of the optional parts of the contract on the environment on
     * stage. One that throws is taken off stage: a package must not be able
     * to break the show.
     */
    _tell(method, ...args) {
        const env = this.env;
        if (!env || typeof env[method] !== 'function') return undefined;
        try {
            return env[method](...args);
        } catch (e) {
            this._environmentFailed(this.envId, e);
            return undefined;
        }
    }

    /**
     * Put an environment on stage (the default one when this device cannot
     * run it). The one it replaces fades out and is unmounted afterwards.
     */
    async _useEnvironment(wanted) {
        const id = resolveEnvironment(wanted, this._envFailed);
        const def = ENVIRONMENTS[id];
        if (id === this._envWanted && def === this._envDef) return;
        this._envWanted = id;
        this._envDef = def;
        const token = ++this._envToken;   // whatever was on its way is no longer wanted
        this._abortMount();
        if (this.env && this.envId === id && this._stage.def === def) return;
        this._flushRetired();
        let env = null, stage = null;
        const mountAbort = new AbortController();
        this._mountAbort = mountAbort;
        let cleanedUp = false;
        const giveUp = () => {
            if (cleanedUp) return;
            cleanedUp = true;
            mountAbort.abort();
            if (this._mountAbort === mountAbort) this._mountAbort = null;
            if (env) {
                try { env.unmount(); } catch (err) { /* already broken */ }
            }
            if (stage) stage.dispose();
        };
        try {
            const Env = await withTimeout(def.load(), ENV_LOAD_MS, 'loading');
            if (token !== this._envToken) {
                giveUp();
                return;
            }
            if (typeof Env !== 'function') throw new Error('the package does not export an environment class');
            stage = new EnvironmentStage({
                def,
                container: this.container,
                anchor: this.canvas,
                hud: this._hud && this._hud.querySelector('.ls-hud-mid'),
                lyrics: this.lyrics,
                onFatal: (e) => this._environmentFailed(id, e),
                internal: def.builtin ? { container: this.container, canvas: this.canvas, backdrop: this.backdrop } : null,
            });
            stage.ctx.signal = mountAbort.signal;
            await stage.loadStyles();
            if (token !== this._envToken) {
                giveUp();
                return;
            }
            // Release a previous GPU context before mounting another GPU environment
            // so two full HDR WebGL/WebGPU pipelines do not coexist in VRAM.
            if (this.env && this._stage && usesGpu(this._stage.def) && usesGpu(def)) {
                const prev = { env: this.env, stage: this._stage };
                this.env = null;
                this.envId = '';
                this._stage = null;
                this._unmount(prev);
            }
            env = new Env();
            let mountPromise;
            try {
                mountPromise = Promise.resolve(env.mount(stage.ctx));
            } catch (syncErr) {
                mountPromise = Promise.reject(syncErr);
            }
            mountPromise.then(() => {
                if (cleanedUp || token !== this._envToken) {
                    try { env.unmount(); } catch (_) { /* late mount cleanup */ }
                    if (stage) stage.dispose();
                }
            }, () => {
                if (cleanedUp || token !== this._envToken) {
                    if (stage) stage.dispose();
                }
            });
            await withTimeout(mountPromise, ENV_LOAD_MS, 'mounting');
            if (token !== this._envToken) {
                giveUp();
                return;
            }
            if (this._mountAbort === mountAbort) this._mountAbort = null;
        } catch (e) {
            giveUp();
            if (token === this._envToken) this._environmentFailed(id, e);
            return;
        }
        const old = this.env ? { env: this.env, stage: this._stage } : null;
        this.env = env;
        this.envId = id;
        this._stage = stage;
        this._envErrors = 0;
        this.container.dataset.lsEnv = id;
        // The old one gives the layout back before the new one takes its own.
        if (old) this._retire(old);
        stage.enter();
        this._tell('setTrack', this.track);
        this._tell('setScore', this.score);
        this._hudAxisAt = 0;
        this._renderHud(true);
    }

    /** An environment could not start, or died on stage: fall back to the default. */
    _environmentFailed(id, err) {
        if (this._envFailed.has(id)) return;
        Logger.error(`LightShow: the "${id}" environment failed.`, err);
        this._envFailed.add(id);
        if (id !== DEFAULT_ENVIRONMENT) {
            window.showToast?.(t('{name} is not available on this device. Back to Classic.', { name: this._envName(id) }), 'info');
        }
        // It never made it on stage: keep what is there.
        if (this.env && this.envId !== id) {
            this._envWanted = this.envId;
            this._envDef = this._stage.def;
            return;
        }
        if (this.env) this._unmount({ env: this.env, stage: this._stage });
        this.env = null;
        this.envId = '';
        this._stage = null;
        this._envWanted = '';
        this._envDef = null;
        if (id !== DEFAULT_ENVIRONMENT && this.active) this._useEnvironment(DEFAULT_ENVIRONMENT);
    }

    /** Take an environment off the page: its own clean-up first, then the host's. */
    _unmount({ env, stage }) {
        try { env.unmount(); } catch (e) { Logger.error('LightShow: environment unmount error:', e); }
        if (stage) stage.dispose();
    }

    _retire(old) {
        try {
            if (typeof old.env.leave === 'function') old.env.leave();
        } catch (e) { Logger.error('LightShow: environment leave error:', e); }
        if (old.stage) old.stage.leave();
        this._retired = old;
        this._retireTimer = setTimeout(() => this._flushRetired(), ENV_FADE_MS);
    }

    _flushRetired() {
        clearTimeout(this._retireTimer);
        this._retireTimer = null;
        const old = this._retired;
        this._retired = null;
        if (old) this._unmount(old);
    }

    /** Take everything off stage (the show stopped or suspended past grace period). */
    _dropEnvironment() {
        this._envToken++;
        this._abortMount();
        this._envWanted = '';
        this._envDef = null;
        this._flushRetired();
        const old = this.env ? { env: this.env, stage: this._stage } : null;
        this.env = null;
        this.envId = '';
        this._stage = null;
        if (this.container) delete this.container.dataset.lsEnv;
        if (old) this._unmount(old);
    }

    _abortMount() {
        if (this._mountAbort) {
            this._mountAbort.abort();
            this._mountAbort = null;
        }
    }

    _clearIdleUnmount() {
        if (this._idleUnmountTimer) {
            clearTimeout(this._idleUnmountTimer);
            this._idleUnmountTimer = null;
        }
    }

    // ----------------------------------------------------------------- loop

    _startLoop() {
        if (this._raf || !this.active || this._suspended) return;
        const loop = (ts) => {
            this._raf = null;
            if (!this.active || this._suspended) return;
            // Low power: render every other frame on a 60 Hz display (the loop itself keeps running).
            if (!this._prefs.lowPower || ts - this._lastFrameAt >= LOW_FRAME_MS) {
                this._lastFrameAt = ts;
                this._frame(ts);
            }
            if (this.active && !this._suspended) this._raf = requestAnimationFrame(loop);
        };
        this._raf = requestAnimationFrame(loop);
    }

    _syncHwBgLoop() {
        if (this.active && this.hardware.enabledCount > 0) {
            this._startHwBgLoop();
        } else {
            this._stopHwBgLoop();
        }
    }

    _isVisualHidden() {
        return (typeof document !== 'undefined' && !!document.hidden)
            || !this.container
            || this.container.classList.contains('hidden');
    }

    _startHwBgLoop() {
        if (!this._hwBgTimer) {
            this._hwBgTimer = setInterval(() => this._tickHardwareBackground(), HW_BG_INTERVAL_MS);
        }
        if (typeof document !== 'undefined' && !this._visBound) {
            this._visBound = true;
            document.addEventListener('visibilitychange', this._onVisibilityChange);
        }
    }

    _stopHwBgLoop() {
        if (this._hwBgTimer) {
            clearInterval(this._hwBgTimer);
            this._hwBgTimer = null;
        }
        if (typeof document !== 'undefined' && this._visBound) {
            this._visBound = false;
            document.removeEventListener('visibilitychange', this._onVisibilityChange);
        }
    }

    _stepMusic(now, dt, prefs) {
        const tPrev = this.clock.t;
        const t = this.clock.update(this.audioEl, now, prefs.offset);
        const running = this.clock.running;
        const scripted = this._scoreActive();
        let F;
        if (scripted) {
            F = this.scoreSrc.frame(t, tPrev, this.clock.jumped);
        } else {
            const live = this._liveSource();
            if (live.graph && running) live.graph.resume();
            F = live.frame(now, dt, running && this.isPlaying());
        }
        F.jumped = this.clock.jumped;
        F.running = running;

        this.conductor.songId = this.songId;
        return this.conductor.update(F, prefs, t, now, dt);
    }

    /** Keep driving physical lighting rigs while the fullscreen player or tab is minimized. */
    _tickHardwareBackground() {
        if (!this.active || !this.audioEl || !this.hardware.enabledCount) return;
        const now = performance.now() / 1000;
        const rafStalled = !this._lastVisualFrameAt || (now - this._lastVisualFrameAt) >= HW_RAF_STALL_S;
        if (!this._isVisualHidden() && !rafStalled) return;

        if (!this._lastTs) this._lastTs = now;
        const dt = clamp(now - this._lastTs, 0.001, 1.0);
        this._lastTs = now;

        const prefs = this._getPrefs();
        const S = this._stepMusic(now, dt, prefs);
        this.hardware.tick(S, this.audioEl, prefs);
        this.conductor.settle(dt);
    }

    _resize(dt, lowPower) {
        const cssW = (this.container && this.container.clientWidth) || window.innerWidth;
        const cssH = (this.container && this.container.clientHeight) || window.innerHeight;
        if (lowPower) {
            // Fixed lowest quality; the adaptive state is left as it was.
            this._slowFor = 0;
            this._tell('resize', cssW, cssH, { tier: 2, lowPower: true, scale: LOW_SCALE });
            return;
        }
        // Adaptive quality: drop resolution/effects when frames run long.
        this._frameEma = lerp(this._frameEma, dt, 0.05);
        this._qualityTimer += dt;
        if (this._frameEma > 1 / 40 && this._qualityTimer > 1.5 && this._quality < 2) {
            this._quality++;
            this._qualityTimer = 0;
        } else if (this._frameEma < 1 / 57 && this._qualityTimer > 8 && this._quality > 0) {
            this._quality--;
            this._qualityTimer = 0;
        } else if (this._frameEma >= 1 / 57 && this._frameEma <= 1 / 40) {
            this._qualityTimer = 0;
        }
        this._slowFor = this._quality === 2 && this._frameEma > 1 / 40 ? this._slowFor + dt : 0;
        if (this._slowFor > SLOW_HINT_AFTER) this._hintLowPower();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        this._tell('resize', cssW, cssH, { tier: this._quality, lowPower: false, scale: dpr * QUALITY_SCALE[this._quality] });
    }

    _frame(ts) {
        if (!this.container || this.container.classList.contains('hidden') || !this.audioEl) {
            if (this._envMenuOpen) this.closeEnvMenu();
            return;
        }
        const now = ts / 1000;
        if (!this._lastTs) this._lastTs = now;
        const dt = clamp(now - this._lastTs, 0.001, 0.1);
        this._lastTs = now;

        const prefs = this._getPrefs();
        // The first environment waits a moment for the server's list, so a show does not open on the wrong one.
        if (!this.env && !environmentsLoaded() && now - this._startedAt < ENV_LIST_WAIT) return;
        const wantedEnv = resolveEnvironment(prefs.environment, this._envFailed);
        // (Also when the package on stage was replaced by another version.)
        if (wantedEnv !== this._envWanted || ENVIRONMENTS[wantedEnv] !== this._envDef) this._useEnvironment(wantedEnv);
        if (!this.env) return;   // still on its way

        if (prefs.lowPower !== this._lowPower) {
            this._lowPower = prefs.lowPower;
            // Leaving low power: the ~30 fps frame times would otherwise read as a slow machine.
            if (!prefs.lowPower) this._frameEma = 1 / 60;
            this.container.classList.toggle('ls-lowpower', prefs.lowPower);
        }
        this._resize(dt, prefs.lowPower);
        const env = this.env;
        if (!env) return;   // it broke on the way
        this._stage.tick(now);
        this._alignHud(now);
        if (this.env !== env) return;

        // ---- Musical state & direction ----
        const S = this._stepMusic(now, dt, prefs);

        // ---- Lyrics on stage ----
        const lyrics = this.lyrics;
        const wantLyrics = prefs.stageLyrics && this.stageLyrics;
        if (wantLyrics && this.songId && lyrics.songId !== this.songId) lyrics.load(this.songId);
        S.lyrics = lyrics;
        S.lyricsOn = !!(wantLyrics && lyrics.ready && lyrics.songId === this.songId);

        this._syncStyleVars(S, now);

        // ---- Environment ----
        try {
            env.update(S);
            this.hardware.tick(S, this.audioEl, prefs);
            this._lastVisualFrameAt = performance.now() / 1000;
            this.conductor.settle(dt);
            env.render(S);
            this._envErrors = 0;
        } catch (e) {
            Logger.error('LightShow render error:', e);
            // The default environment has nothing to fall back to; any other is taken off stage.
            if (this.envId !== DEFAULT_ENVIRONMENT && ++this._envErrors >= ENV_MAX_ERRORS) this._environmentFailed(this.envId, e);
        }
        this._syncHud(prefs);
    }

    /**
     * The show's palette as CSS variables on the player (`--ls-a`, `--ls-b`,
     * `--ls-c`, `--ls-w`, `--ls-deep`, each "r g b"), so an environment's
     * stylesheet can colour the player with the music: `rgb(var(--ls-a) / 0.6)`.
     * A palette only moves at section changes, so this rarely touches the page.
     */
    _syncStyleVars(S, now) {
        if (now - (this._varsAt || 0) < STYLE_VARS_EVERY) return;
        this._varsAt = now;
        const values = PALETTE_KEYS.map((k) => S.palette[k].map((v) => Math.round(clamp(v, 0, 255))).join(' '));
        const key = values.join('|');
        if (key === this._varsKey) return;
        this._varsKey = key;
        PALETTE_KEYS.forEach((k, i) => this.container.style.setProperty(`--ls-${k}`, values[i]));
    }

    _clearStyleVars() {
        this._varsKey = '';
        this._varsAt = 0;
        if (this.container) for (const k of PALETTE_KEYS) this.container.style.removeProperty(`--ls-${k}`);
    }

    /**
     * The show is still struggling at the lowest auto quality: offer low power
     * on stage. The card stays until it is answered (once per session).
     */
    _hintLowPower() {
        this._slowFor = -Infinity;
        if (this._lpPending) return;
        try {
            if (sessionStorage.getItem(SLOW_HINT_KEY)) return;
        } catch (e) { /* offer it anyway */ }
        this._lpPending = true;
        this._ensureLowPowerPrompt();
        this._lpPrompt.classList.remove('done');
        this._lpPrompt.classList.add('show');
    }

    _ensureLowPowerPrompt() {
        if (this._lpPrompt || !this.container) return;
        const el = document.createElement('div');
        el.className = 'ls-lp-prompt';
        el.setAttribute('role', 'status');
        el.innerHTML = `<p class="ls-lp-ask"><b>${t('The light show is running slowly on this device.')}</b>`
            + ` ${t('Low Performance Mode keeps it smooth with lighter effects.')}</p>`
            + `<p class="ls-lp-done"><b>${t('Low Performance Mode is on.')}</b> ${t('You can change it in Settings → Light Show.')}</p>`
            + `<div class="ls-lp-actions"><button type="button" class="ls-lp-later">${t('Not now')}</button>`
            + `<button type="button" class="ls-lp-on">${t('Turn on')}</button></div>`;
        const answer = (on) => {
            this._lpPending = false;
            try { sessionStorage.setItem(SLOW_HINT_KEY, '1'); } catch (e) { /* ignore */ }
            if (!on) {
                el.classList.remove('show');
                return;
            }
            try { localStorage.setItem(LOW_POWER_KEY, '1'); } catch (e) { /* ignore */ }
            document.dispatchEvent(new CustomEvent('rainy:low-power', { detail: { enabled: true } }));
            this._prefsAt = -1;   // apply on the next frame
            el.classList.add('done');
            clearTimeout(this._lpTimer);
            this._lpTimer = setTimeout(() => el.classList.remove('show'), 4000);
        };
        el.querySelector('.ls-lp-later').addEventListener('click', (e) => { e.stopPropagation(); answer(false); });
        el.querySelector('.ls-lp-on').addEventListener('click', (e) => { e.stopPropagation(); answer(true); });
        this.container.appendChild(el);
        this._lpPrompt = el;
    }

    // ------------------------------------------------------------------ HUD

    _ensureHud() {
        if (this._hud || !this.container) return;
        const el = document.createElement('div');
        el.className = 'ls-hud';
        el.innerHTML = '<span class="ls-hud-side ls-hud-l"><b></b><small>BPM</small></span>'
            + '<span class="ls-hud-mid">'
            + `<button type="button" class="ls-hud-btn ls-hud-env" aria-haspopup="menu" aria-expanded="false" hidden>${ENV_ICON}</button>`
            + `<button type="button" class="ls-hud-btn ls-hud-lyrics" title="${t('Lyrics on stage')}" aria-pressed="false">${MIC_ICON}</button>`
            + `<button type="button" class="ls-hud-btn ls-hud-queue" title="${t('Up Next')}" aria-pressed="false" hidden>${QUEUE_ICON}</button>`
            + '</span>'
            + '<span class="ls-hud-side ls-hud-r"><span class="ls-hud-meta"></span></span>';
        el.querySelector('.ls-hud-lyrics').addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeEnvMenu();
            this._toggleStageLyrics();
        });
        el.querySelector('.ls-hud-env').addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleEnvMenu();
        });
        el.querySelector('.ls-hud-queue').addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeEnvMenu();
            this.container.classList.toggle('ls-queue-peek');
        });
        this.container.appendChild(el);
        this._hud = el;
    }

    /** Environments this device can run (and that have not failed here). */
    _usableEnvironments() {
        return environmentIds().filter((id) => resolveEnvironment(id, this._envFailed) === id);
    }

    /** An environment's name as shown to the user. */
    _envName(id) {
        const def = ENVIRONMENTS[id];
        if (!def) return id;
        return def.builtin ? t(def.name) : environmentText(id, 'name', getLanguage());
    }

    /** An environment's description as shown to the user. */
    _envDescription(id) {
        const def = ENVIRONMENTS[id];
        if (!def) return '';
        return def.builtin ? t(def.description) : environmentText(id, 'description', getLanguage());
    }

    /** Switch to a chosen environment and save the preference. */
    _selectEnvironment(id) {
        this.closeEnvMenu({ restoreFocus: true });
        const usable = this._usableEnvironments();
        if (!usable.includes(id)) return;
        const current = this._envWanted || this.envId || DEFAULT_ENVIRONMENT;
        if (id === current) return;
        if (window.app && window.app.savePreferences) window.app.savePreferences({ lightshow_environment: id });
        this._prefsAt = -1;   // picked up on the next frame
        window.showToast?.(t('Environment: {name}', { name: this._envName(id) }), 'info');
        this._renderHud(true);
    }

    _ensureEnvMenu() {
        if (this._envMenu || !this.container) return this._envMenu;
        const menu = document.createElement('div');
        menu.className = 'ls-env-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', t('Environment'));
        menu.innerHTML = '<div class="ls-env-menu-head"></div><div class="ls-env-menu-list"></div>';
        menu.addEventListener('click', (e) => e.stopPropagation());
        this.container.appendChild(menu);
        this._envMenu = menu;
        return menu;
    }

    _renderEnvMenu() {
        const menu = this._ensureEnvMenu();
        if (!menu) return;
        const head = menu.querySelector('.ls-env-menu-head');
        const list = menu.querySelector('.ls-env-menu-list');
        const label = t('Environment');
        menu.setAttribute('aria-label', label);
        head.textContent = label;
        const activeId = this._envWanted || this.envId || DEFAULT_ENVIRONMENT;
        const items = this._usableEnvironments().map((id) => {
            const def = ENVIRONMENTS[id];
            const selected = id === activeId;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ls-env-option';
            btn.dataset.env = id;
            btn.setAttribute('role', 'menuitemradio');
            btn.setAttribute('aria-checked', String(selected));

            const thumb = document.createElement('span');
            thumb.className = 'ls-env-thumb';
            if (def && def.preview) {
                const img = document.createElement('img');
                img.src = def.preview;
                img.alt = '';
                img.loading = 'lazy';
                img.decoding = 'async';
                img.addEventListener('error', () => img.remove(), { once: true });
                thumb.appendChild(img);
            }

            const info = document.createElement('span');
            info.className = 'ls-env-info';
            const nameRow = document.createElement('span');
            nameRow.className = 'ls-env-name';
            const nameText = document.createElement('span');
            nameText.className = 'ls-env-name-text';
            nameText.textContent = this._envName(id);
            nameRow.appendChild(nameText);
            if (def && def.dev) {
                const tag = document.createElement('span');
                tag.className = 'ls-env-tag';
                tag.textContent = t('Development');
                nameRow.appendChild(tag);
            }
            info.appendChild(nameRow);
            const descText = this._envDescription(id);
            if (descText) {
                const desc = document.createElement('span');
                desc.className = 'ls-env-desc';
                desc.textContent = descText;
                info.appendChild(desc);
            }

            const check = document.createElement('span');
            check.className = 'ls-env-check';
            check.setAttribute('aria-hidden', 'true');
            check.innerHTML = CHECK_ICON;

            btn.append(thumb, info, check);
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._selectEnvironment(id);
            });
            return btn;
        });
        list.replaceChildren(...items);
    }

    _positionEnvMenu() {
        if (!this._envMenu || !this._hud || !this.container) return;
        const btn = this._hud.querySelector('.ls-hud-env');
        if (!btn) return;
        const c = this.container.getBoundingClientRect();
        const b = btn.getBoundingClientRect();
        const w = this._envMenu.offsetWidth || 292;
        const pad = 12;
        const top = Math.max(pad, Math.round(b.bottom - c.top + 10));
        const rawLeft = Math.round(b.left - c.left + b.width / 2 - w / 2);
        const left = clamp(rawLeft, pad, Math.max(pad, Math.round(c.width - w - pad)));
        this._envMenu.style.top = `${top}px`;
        this._envMenu.style.left = `${left}px`;
    }

    _toggleEnvMenu() {
        if (this._envMenuOpen) this.closeEnvMenu({ restoreFocus: true });
        else this._openEnvMenu();
    }

    _openEnvMenu() {
        if (this._envMenuOpen || this._usableEnvironments().length < 2) return;
        const menu = this._ensureEnvMenu();
        if (!menu) return;
        this._renderEnvMenu();
        this._envMenuOpen = true;
        clearTimeout(this._hudTimer);
        if (this._hud) {
            this._hud.classList.add('menu-open');
            const envBtn = this._hud.querySelector('.ls-hud-env');
            if (envBtn) envBtn.setAttribute('aria-expanded', 'true');
        }
        if (this.container) {
            this.container.classList.add('ls-env-menu-open');
            this.container.classList.remove('ls-idle');
        }
        menu.classList.add('show');
        this._positionEnvMenu();

        this._onEnvMenuOutside = (e) => {
            const envBtn = this._hud && this._hud.querySelector('.ls-hud-env');
            if (menu.contains(e.target) || (envBtn && envBtn.contains(e.target))) return;
            this.closeEnvMenu();
        };
        this._onEnvMenuKey = (e) => {
            if (!this._envMenuOpen) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.closeEnvMenu({ restoreFocus: true });
                return;
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
            const opts = [...menu.querySelectorAll('.ls-env-option')];
            if (!opts.length) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const idx = opts.indexOf(document.activeElement);
            let next = 0;
            if (e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % opts.length;
            else if (e.key === 'ArrowUp') next = idx < 0 ? opts.length - 1 : (idx - 1 + opts.length) % opts.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = opts.length - 1;
            opts[next].focus();
        };
        this._onEnvMenuResize = () => this._positionEnvMenu();
        document.addEventListener('pointerdown', this._onEnvMenuOutside, true);
        document.addEventListener('keydown', this._onEnvMenuKey, true);
        window.addEventListener('resize', this._onEnvMenuResize, { passive: true });

        const focusTarget = menu.querySelector('.ls-env-option[aria-checked="true"]') || menu.querySelector('.ls-env-option');
        if (focusTarget) focusTarget.focus();
    }

    /** Close the HUD environment selector popover if open. */
    closeEnvMenu({ restoreFocus = false } = {}) {
        if (!this._envMenuOpen) return;
        this._envMenuOpen = false;
        if (this._envMenu) this._envMenu.classList.remove('show');
        if (this._hud) {
            this._hud.classList.remove('menu-open');
            const envBtn = this._hud.querySelector('.ls-hud-env');
            if (envBtn) {
                envBtn.setAttribute('aria-expanded', 'false');
                if (restoreFocus) envBtn.focus();
            }
        }
        if (this.container) this.container.classList.remove('ls-env-menu-open');
        if (this._onEnvMenuOutside) document.removeEventListener('pointerdown', this._onEnvMenuOutside, true);
        if (this._onEnvMenuKey) document.removeEventListener('keydown', this._onEnvMenuKey, true);
        if (this._onEnvMenuResize) window.removeEventListener('resize', this._onEnvMenuResize);
        this._onEnvMenuOutside = null;
        this._onEnvMenuKey = null;
        this._onEnvMenuResize = null;
        if (this.active && this._hud && !this._hud.classList.contains('compact')) {
            clearTimeout(this._hudTimer);
            this._hudTimer = setTimeout(() => this._hud && !this._envMenuOpen && this._hud.classList.add('compact'), 4500);
        }
    }

    _toggleStageLyrics() {
        const on = !this.stageLyrics;
        this.stageLyrics = on;
        this._renderHud(true);
        const songId = this.songId;
        if (!on || !songId) return;
        this.lyrics.load(songId).then(() => {
            if (this.stageLyrics && this.songId === songId && this.lyrics.songId === songId && !this.lyrics.ready) {
                window.showToast?.('No synced lyrics for this song', 'info');
            }
        });
    }

    _syncHud(prefs) {
        const hud = this._hud;
        const btn = hud && hud.querySelector('.ls-hud-lyrics');
        if (!btn) return;
        // The settings toggle decides whether stage lyrics are offered at all.
        btn.hidden = !prefs.stageLyrics;
        const on = !!prefs.stageLyrics && this.stageLyrics;
        const pressed = String(on);
        if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
        const missing = on && !this.lyrics.ready;
        btn.classList.toggle('missing', missing);

        // The environment button is only there when there is a choice.
        const env = hud.querySelector('.ls-hud-env');
        env.hidden = this._usableEnvironments().length < 2;
        if (env.hidden && this._envMenuOpen) this.closeEnvMenu();
        if (this.envId && env.dataset.env !== this.envId) {
            env.dataset.env = this.envId;
            env.title = t('Environment: {name}', { name: this._envName(this.envId) });
            if (this._envMenuOpen) this._renderEnvMenu();
        }
        // An immersive environment folds the queue away: this button brings it back over the show.
        const queue = hud.querySelector('.ls-hud-queue');
        queue.hidden = !(this._stage && this._stage.layout === 'immersive');
        const peek = String(!queue.hidden && this.container.classList.contains('ls-queue-peek'));
        if (queue.getAttribute('aria-pressed') !== peek) queue.setAttribute('aria-pressed', peek);
        // Compact, the HUD is just its buttons.
        const n = hud.querySelectorAll('.ls-hud-btn:not([hidden])').length;
        if (n !== this._hudButtons) {
            this._hudButtons = n;
            hud.style.setProperty('--ls-hud-mid', `${Math.max(0, n * HUD_BTN + (n - 1) * HUD_GAP)}px`);
        }
    }

    _setStatus(status, force = false) {
        const changed = force || status !== this.status;
        this.status = status;
        if (changed) this._renderHud(true);
    }

    /** The environment says where the HUD sits: top centre, or on some axis of its layout. */
    _alignHud(now) {
        const hud = this._hud;
        if (!hud || now - (this._hudAxisAt || 0) < 0.2) return;
        this._hudAxisAt = now;
        const x = typeof this.env.hudAxis === 'function' ? this._tell('hudAxis', now) : null;
        if (x === undefined) return;
        if (x === null) {
            // Plain show: pinned to the top centre of the screen.
            if (this._hudX !== null) {
                this._hudX = null;
                hud.style.left = '';
                hud.classList.remove('stage-pos');
                if (this._envMenuOpen) this._positionEnvMenu();
            }
            return;
        }
        hud.classList.add('stage-pos');
        if (x !== this._hudX) {
            this._hudX = x;
            hud.style.left = `${x}px`;
            if (this._envMenuOpen) this._positionEnvMenu();
        }
    }

    _renderHud(expand) {
        const el = this._hud;
        if (!el || !this.active) return;
        const synced = this.status === 'synced' && !!this.score;
        let meta;
        if (synced) {
            el.querySelector('.ls-hud-l b').textContent = String(Math.round(this.score.tempo));
            meta = t(GENRE_NAMES[this.score.profile.genre] || 'Synced');
        } else if (this.status === 'analysing') meta = t('Analysing song');
        else if (this.status === 'loading') meta = t('Loading show');
        else meta = t('Live');
        el.querySelector('.ls-hud-meta').textContent = meta;
        el.dataset.status = synced ? 'synced' : this.status;
        el.classList.add('show');
        if (expand) {
            el.classList.remove('compact');
            clearTimeout(this._hudTimer);
            this._hudTimer = setTimeout(() => {
                if (!this._envMenuOpen) el.classList.add('compact');
            }, 4500);
        }
    }
}

/** `promise`, or a rejection if it has not settled in `ms`. */
function withTimeout(promise, ms, what) {
    let timer;
    const late = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out ${what}`)), ms);
    });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function usesGpu(def) {
    return !!(def && Array.isArray(def.requires) && def.requires.some((r) => r === 'webgl' || r === 'webgl2' || r === 'webgpu'));
}

function readLowPower() {
    try {
        return localStorage.getItem(LOW_POWER_KEY) === '1';
    } catch (e) {
        return false;
    }
}
