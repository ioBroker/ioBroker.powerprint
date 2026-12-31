import { median, quantile, relativeSpread } from './stats';
import type { Fingerprint, Run } from './types';

/**
 * Describes what the runs have in common
 *
 * @param id ID of the fingerprint
 * @param runs At least one run, all of the same circuit
 * @returns The fingerprint
 */
export function createFingerprint(id: string, runs: Run[]): Fingerprint {
    const durations = runs.map(run => (run.end - run.start) / 1000);
    return {
        id,
        channel: runs[0].channel,
        power: median(runs.map(run => run.power)),
        spread: relativeSpread(runs.map(run => run.power)),
        duration: median(durations),
        durationMin: quantile(durations, 0.1),
        durationMax: quantile(durations, 0.9),
        inrush: median(runs.map(run => run.inrush)),
        energy: median(runs.map(run => run.energy)),
        runs: runs.length,
    };
}

/**
 * Allowed relative deviation of the power
 *
 * @param fingerprint The fingerprint
 * @returns e.g. 0.1 for 10 %
 */
function powerTolerance(fingerprint: Fingerprint): number {
    // Small consumers disappear in the noise of the others, so they need more tolerance
    const smallest = Math.max(0.08, 12 / fingerprint.power);
    return Math.min(0.25, Math.max(smallest, fingerprint.spread * 2.5));
}

/**
 * Compares a run with a fingerprint
 *
 * @param fingerprint The fingerprint
 * @param power Power of the run in W
 * @param duration Duration of the run in s, undefined while it is still on
 * @returns The distance: 0 = the same, up to 1 = matches, above = something else
 */
export function distance(fingerprint: Fingerprint, power: number, duration?: number): number {
    const byPower = Math.log(power / fingerprint.power) / powerTolerance(fingerprint);
    let byDuration = 0;
    if (duration !== undefined) {
        // A fingerprint of few runs does not know the shortest and the longest run yet
        const margin = fingerprint.runs < 10 ? 2.5 : 1.6;
        const shortest = fingerprint.durationMin / margin;
        const longest = fingerprint.durationMax * margin;
        if (duration < shortest) {
            byDuration = Math.log(shortest / Math.max(duration, 1)) / Math.LN2;
        } else if (duration > longest) {
            byDuration = Math.log(duration / longest) / Math.LN2;
        }
    }
    return Math.sqrt(byPower * byPower + byDuration * byDuration);
}
