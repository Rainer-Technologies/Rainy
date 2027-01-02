/** Songs a task must get through while we watch before its pace means anything. */
const ENOUGH = 2;

/**
 * How far a set of tasks is, and how long the rest will take at the pace seen
 * so far. They run side by side, so the slowest one decides.
 */
export class Estimate {
    constructor() {
        this._first = new Map();
    }

    /**
     * @param {Record<string, { done: number, total: number, active: boolean }>} tasks
     * @param {number} now in seconds
     * @returns {{ share: number, seconds: number | null }} share from 0 to 1; seconds left, or null while unknown
     */
    update(tasks, now) {
        let share = 0;
        let seconds = 0;
        const list = Object.entries(tasks);
        for (const [name, { done, total, active }] of list) {
            // What is over is over, even if some songs could not be done.
            if (!active || !total) {
                share += 1;
                continue;
            }
            share += Math.min(1, done / total);
            if (!this._first.has(name)) this._first.set(name, { done, now });
            const first = this._first.get(name);
            const gone = done - first.done;
            if (gone < ENOUGH || now <= first.now) seconds = null;
            else if (seconds !== null) seconds = Math.max(seconds, ((total - done) * (now - first.now)) / gone);
        }
        return { share: list.length ? share / list.length : 1, seconds };
    }
}

/** Seconds as something to say: { unit: 'soon' | 'minutes' | 'hours', count }, or null. */
export function roughly(seconds) {
    if (seconds === null) return null;
    const minutes = seconds / 60;
    if (minutes < 2) return { unit: 'soon', count: 1 };
    if (minutes < 20) return { unit: 'minutes', count: Math.round(minutes) };
    if (minutes < 90) return { unit: 'minutes', count: Math.round(minutes / 5) * 5 };
    return { unit: 'hours', count: Math.round(minutes / 60) };
}
