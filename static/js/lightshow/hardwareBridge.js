/**
 * Client-side sync beacon for Rainy's server-side physical lighting bridge
 * (WLED DDP / Art-Net DMX512 / sACN E1.31 / UDP JSON).
 *
 * Zero overhead when no LAN hardware targets are enabled: checks once on show
 * start (or when Settings changes) and becomes a pure no-op when disabled.
 *
 * When enabled:
 *   - Scripted songs send lightweight clock + palette anchors at ~2.5 Hz (and
 *     immediately on seek / play-pause / song change) while the server renders
 *     each target at 40 Hz with predictive lookahead `t + target.latency_ms`.
 *   - Live/unscripted fallback pushes compact frame state at ~10 Hz.
 */
import { useLightshowService } from '../services/lightshow.js';

const SCRIPTED_BEACON_S = 0.4;
const LIVE_BEACON_S = 0.1;

export class HardwareBridgeClient {
    constructor() {
        this.enabledCount = 0;
        this._lastSentAt = -1;
        this._lastSongId = -1;
        this._lastPlaying = false;
        this._lastPalKey = '';
        this._inFlight = false;
        this._active = false;
    }

    async refresh() {
        try {
            const res = await useLightshowService().hardwareTargets();
            const val = res && !res.error ? res.value : null;
            this.enabledCount = val && val.success ? (Number(val.enabled_count) || 0) : 0;
        } catch (e) {
            this.enabledCount = 0;
        }
    }

    tick(S, audioEl, prefs) {
        if (!this.enabledCount || !S || !S.F) return;
        const now = S.now || (performance.now() / 1000);
        const playing = !!S.running;
        const F = S.F;
        const scripted = !!F.scripted;
        const interval = scripted ? SCRIPTED_BEACON_S : LIVE_BEACON_S;
        const P = S.palette;
        const palKey = S.paletteKey || S.paletteSig || '';
        const changed = F.jumped
            || playing !== this._lastPlaying
            || (S.songId || 0) !== this._lastSongId
            || palKey !== this._lastPalKey;

        if (!changed && !playing) return;
        if (!changed && now - this._lastSentAt < interval) return;
        if (this._inFlight && !changed) return;

        this._lastSentAt = now;
        this._lastPlaying = playing;
        this._lastSongId = S.songId || 0;
        this._lastPalKey = palKey;
        this._active = playing;

        const payload = {
            songId: S.songId || 0,
            playing,
            t: S.t || 0,
            rate: (audioEl && Number.isFinite(audioEl.playbackRate) && audioEl.playbackRate > 0) ? audioEl.playbackRate : 1,
            offset: (prefs && prefs.offset) || 0,
            accentHue: S.accentHue,
            paletteMode: S.paletteMode || 'key',
            coverPalette: S.coverPalette || null,
            hueShift: (S.dna && Number.isFinite(S.dna.hueShift)) ? S.dna.hueShift : 0,
            sectionIdx: (F.section && Number.isFinite(F.section.idx)) ? F.section.idx : -1,
            reduceFlashing: !!(prefs && prefs.reduceFlashing),
        };
        if (P) {
            payload.palette = {
                a: P.a.map(Math.round),
                b: P.b.map(Math.round),
                c: P.c.map(Math.round),
                w: P.w.map(Math.round),
                deep: P.deep.map(Math.round),
            };
        }
        if (!scripted) {
            payload.live = {
                section: (F.section && F.section.label) || 'verse',
                beat: F.beat || 0,
                bar: F.bar || 0,
                beatPhase: F.beatPhase || 0,
                rms: F.bands ? F.bands.rms : 0.4,
                sub: F.bands ? F.bands.sub : 0.3,
                pan: F.bands && F.bands.pan != null ? F.bands.pan : 0.5,
                kick: S.pulse ? S.pulse.k : 0,
                snare: S.pulse ? S.pulse.s : 0,
                hat: S.pulse ? S.pulse.h : 0,
                dim: S.dim ?? 1,
                flash: S.flashAmt || 0,
                a: P.a.map(Math.round),
                b: P.b.map(Math.round),
                c: P.c.map(Math.round),
                w: P.w.map(Math.round),
                deep: P.deep.map(Math.round),
            };
        }
        this._send(payload);
    }

    stop() {
        if (!this.enabledCount && !this._active) return;
        this._active = false;
        this._lastPlaying = false;
        this._send({ songId: 0, playing: false, t: 0 });
    }

    _send(payload) {
        this._inFlight = true;
        useLightshowService().syncHardware(payload)
            .catch(() => {})
            .finally(() => { this._inFlight = false; });
    }
}
