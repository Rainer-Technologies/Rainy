import { RequestHelper, ResponseError } from "../helper/request.js";
import { Err, Result } from "../helper/result.js";
import { Service } from "./index.js";

/**
 * @typedef {Object} ErrorModel
 * @property {string} error
 */

/**
 * @typedef {Object} LightshowJob
 * @property {number} id
 * @property {number|null} song_id
 * @property {'song'|'backfill'} scope
 * @property {boolean} force
 * @property {'queued'|'running'|'completed'|'failed'} status
 * @property {number} progress
 * @property {string|null} message
 * @property {object|null} result
 * @property {string|null} error
 * @property {string|null} created_at
 * @property {string|null} completed_at
 */

export class LightshowService extends Service {
    constructor() {
        super('/api/music');
    }

    /**
     * Full score for playback. When the song has no up-to-date show yet the
     * server queues its analysis and answers `{ success: false, pending }`.
     * @param {number} songId
     * @returns {Promise<Result<{ success: boolean, lightshow?: object, pending?: boolean, job?: LightshowJob }, ErrorModel | ResponseError>>}
     */
    get(songId) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow`)));
    }

    /**
     * Lightweight summary (tempo, profile, sections) + latest analysis job.
     * @param {number} songId
     * @returns {Promise<Result<{ success: boolean, show: object|null, job: LightshowJob|null }, ErrorModel | ResponseError>>}
     */
    status(songId) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow/status`)));
    }

    /**
     * Queue a forced re-analysis of one song.
     * @param {number} songId
     * @returns {Promise<Result<{ success: boolean, job: LightshowJob }, ErrorModel | ResponseError>>}
     */
    analyze(songId) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow/analyze`), {
            method: 'POST',
        }));
    }

    /**
     * @param {number} songId
     * @returns {Promise<Result<{ success: boolean }, ErrorModel | ResponseError>>}
     */
    remove(songId) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow`), {
            method: 'DELETE'
        }));
    }

    /**
     * Persist non-destructive per-song cue points, timing nudge, or palette pins.
     * @param {number} songId
     * @param {object} overrides
     */
    saveOverrides(songId, overrides) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow/overrides`), {
            method: 'PUT',
            body: { overrides },
        }));
    }

    /**
     * Reset per-song overrides back to the raw analysed score.
     * @param {number} songId
     */
    resetOverrides(songId) {
        return this.wrap(RequestHelper.request(this.url(`/song/${songId}/lightshow/overrides`), {
            method: 'DELETE',
        }));
    }

    /**
     * Queue a library-wide analysis (missing/outdated shows, or all with force).
     * @param {boolean} [force]
     * @returns {Promise<Result<{ success: boolean, job: LightshowJob }, ErrorModel | ResponseError>>}
     */
    backfill(force = false) {
        return this.wrap(RequestHelper.request(this.url('/lightshow/backfill'), {
            method: 'POST',
            body: { force },
        }));
    }

    /**
     * Live queue, recent history and library coverage.
     * @returns {Promise<Result<{ success: boolean, coverage: { ready: number, total: number }, queue: LightshowJob[], history: LightshowJob[] }, ErrorModel | ResponseError>>}
     */
    jobs() {
        return this.wrap(RequestHelper.request(this.url('/lightshow/jobs')));
    }

    async _wrapWithServerError(requestPromise) {
        const res = await this.wrap(requestPromise);
        if (res.error && res.error.response && !res.error.response.bodyUsed) {
            try {
                const body = await res.error.response.json();
                if (body && typeof body.error === 'string') {
                    return Err(body);
                }
            } catch (_) {
                // Keep generic ResponseError when body is not JSON.
            }
        }
        return res;
    }

    /** Physical lighting targets (WLED DDP / Art-Net DMX / sACN / UDP JSON / ELK-BLEDOB). */
    hardwareTargets() {
        return this.wrap(RequestHelper.request(this.url('/lightshow/hardware/targets')));
    }

    createHardwareTarget(payload) {
        return this.wrap(RequestHelper.request(this.url('/lightshow/hardware/targets'), {
            method: 'POST',
            body: payload,
        }));
    }

    updateHardwareTarget(id, payload) {
        return this.wrap(RequestHelper.request(this.url(`/lightshow/hardware/targets/${id}`), {
            method: 'PUT',
            body: payload,
        }));
    }

    deleteHardwareTarget(id) {
        return this.wrap(RequestHelper.request(this.url(`/lightshow/hardware/targets/${id}`), {
            method: 'DELETE',
        }));
    }

    testHardwareTarget(id) {
        return this._wrapWithServerError(RequestHelper.request(this.url(`/lightshow/hardware/targets/${id}/test`), {
            method: 'POST',
        }));
    }

    scanBleHardware(options = {}) {
        return this._wrapWithServerError(RequestHelper.request(this.url('/lightshow/hardware/ble/scan'), {
            method: 'POST',
            body: options,
        }));
    }

    syncHardware(payload) {
        return this.wrap(RequestHelper.request(this.url('/lightshow/hardware/sync'), {
            method: 'POST',
            body: payload,
        }));
    }
}

const __singleton = new LightshowService();

/**
 * @returns {LightshowService}
 */
export function useLightshowService() {
    return __singleton;
};
