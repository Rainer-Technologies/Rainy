import { RequestHelper } from "../helper/request.js";
import { Service } from "./index.js";

export class InsightsService extends Service {
    constructor() {
        super('/api/insights');
    }

    /** Insights payload. `dates` (array of YYYY-MM-DD) filters stats to those days. */
    getSummary(dates) {
        const q = (dates && dates.length) ? `?dates=${encodeURIComponent(dates.join(','))}` : '';
        return this.wrap(RequestHelper.request(this.url('/summary' + q)));
    }

    /** Year-in-review "Wrapped" card. */
    getWrapped(year) {
        const q = year ? `?year=${year}` : '';
        return this.wrap(RequestHelper.request(this.url('/wrapped' + q)));
    }

    /** One day's listening detail (hourly clock, totals, tops, listens). */
    getDay(dateIso) {
        return this.wrap(RequestHelper.request(this.url(`/day?date=${encodeURIComponent(dateIso)}`)));
    }

    /** Available months/years + past rendered Wrapped video jobs. */
    getWrappedPeriods() {
        return this.wrap(RequestHelper.request(this.url('/wrapped/periods')));
    }

    /** Enqueue a new Remotion Wrapped video render job. */
    renderWrappedVideo(payload) {
        return this.wrap(RequestHelper.request(this.url('/wrapped/render'), {
            method: 'POST',
            body: payload,
        }));
    }

    /** Poll a single Wrapped video render job. */
    getWrappedJob(jobId) {
        return this.wrap(RequestHelper.request(this.url(`/wrapped/jobs/${jobId}`)));
    }

    /** Delete a rendered Wrapped video job and file. */
    deleteWrappedJob(jobId) {
        return this.wrap(RequestHelper.request(this.url(`/wrapped/jobs/${jobId}`), {
            method: 'DELETE',
        }));
    }

    /** Stream or download URL for a completed Wrapped MP4. */
    getWrappedVideoUrl(jobId, download = false) {
        return this.url(`/wrapped/video/${jobId}${download ? '?download=1' : ''}`);
    }
}

const __singleton = new InsightsService();

/** @returns {InsightsService} */
export function useInsightsService() {
    return __singleton;
}
