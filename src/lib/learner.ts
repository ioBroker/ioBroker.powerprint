import { guessKinds } from './consumerKind';
import { createFingerprint, distance } from './fingerprint';
import { median } from './stats';
import type { Candidate, CandidateHint, Device, Fingerprint, Run } from './types';

const DAY_MS = 86_400_000;
/** Runs belong together if their durations differ at most by this factor */
const DURATION_FACTOR = Math.log(3);

/** A run with the logarithms that are needed again and again */
interface Point {
    run: Run;
    power: number;
    duration: number;
}

function near(a: { power: number; duration: number }, b: { power: number; duration: number }): boolean {
    const powerScale = Math.max(0.08, 12 / Math.exp(Math.min(a.power, b.power)));
    const byPower = (a.power - b.power) / powerScale;
    if (Math.abs(byPower) > 1) {
        return false;
    }
    const byDuration = (a.duration - b.duration) / DURATION_FACTOR;
    return byPower * byPower + byDuration * byDuration <= 1;
}

/**
 * All points near a center
 *
 * @param points The points, sorted by the power
 * @param center The center
 * @param center.power Logarithm of the power
 * @param center.duration Logarithm of the duration
 */
function neighbors(points: Point[], center: { power: number; duration: number }): Point[] {
    // Twice the tolerance, as it grows for the smaller consumers below the center
    const reach = Math.max(0.08, 24 / Math.exp(center.power));
    let low = 0;
    let high = points.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (points[middle].power < center.power - reach) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    const result: Point[] = [];
    for (let i = low; i < points.length && points[i].power <= center.power + reach; i++) {
        if (near(center, points[i])) {
            result.push(points[i]);
        }
    }
    return result;
}

/**
 * Finds groups of similar runs. The densest group is taken first, then the densest of the remaining runs and so on.
 * So every group is limited in size and two consumers do not grow together through single runs between them.
 *
 * @param runs Runs of one circuit
 * @param minRuns Smallest size of a group
 * @returns The groups
 */
export function groupRuns(runs: Run[], minRuns: number): Run[][] {
    let points: Point[] = runs
        .map(run => ({
            run,
            power: Math.log(run.power),
            duration: Math.log(Math.max(1, (run.end - run.start) / 1000)),
        }))
        .sort((a, b) => a.power - b.power);

    // Number of similar runs for every run. The list is sorted by the power, so only neighbors must be compared
    const density = new Map<Point, number>(points.map(point => [point, 1]));
    for (let i = 0; i < points.length; i++) {
        const reach = points[i].power + Math.max(0.08, 12 / Math.exp(points[i].power));
        for (let j = i + 1; j < points.length && points[j].power <= reach; j++) {
            if (near(points[i], points[j])) {
                density.set(points[i], density.get(points[i])! + 1);
                density.set(points[j], density.get(points[j])! + 1);
            }
        }
    }

    const seeds = [...points].sort((a, b) => density.get(b)! - density.get(a)! || a.run.start - b.run.start);
    const used = new Set<Point>();
    const groups: Run[][] = [];
    for (const seed of seeds) {
        if (density.get(seed)! < minRuns) {
            break;
        }
        if (used.has(seed)) {
            continue;
        }
        let center = { power: seed.power, duration: seed.duration };
        let members: Point[] = [];
        for (let round = 0; round < 3; round++) {
            const next = neighbors(points, center);
            if (!next.length) {
                break;
            }
            members = next;
            center = { power: median(next.map(p => p.power)), duration: median(next.map(p => p.duration)) };
        }
        if (members.length >= minRuns) {
            members.forEach(point => used.add(point));
            points = points.filter(point => !used.has(point));
            groups.push(members.map(point => point.run));
        }
    }
    return groups;
}

function hintsOf(fingerprint: Fingerprint, days: number): CandidateHint[] {
    const hints: CandidateHint[] = [];
    if (fingerprint.runs < 8) {
        hints.push('fewRuns');
    }
    if (days < 3) {
        hints.push('shortObservation');
    }
    if (fingerprint.spread > 0.07) {
        hints.push('wideSpread');
    }
    if (fingerprint.power < 80) {
        hints.push('weakSignal');
    }
    return hints;
}

/**
 * Finds consumers in the runs that do not belong to a device
 *
 * @param runs The unknown runs of all circuits
 * @param minRuns Smallest number of runs of a candidate
 * @param previous The last candidates, so that the same group keeps its ID
 * @param devices The confirmed devices
 * @param createId Creates a new unique ID
 * @returns The candidates with their runs, the one with the most energy first
 */
export function findCandidates(
    runs: Run[],
    minRuns: number,
    previous: Fingerprint[],
    devices: Device[],
    createId: () => string,
): { candidate: Candidate; runs: Run[] }[] {
    const channels = new Map<string, Run[]>();
    for (const run of runs) {
        const list = channels.get(run.channel);
        if (list) {
            list.push(run);
        } else {
            channels.set(run.channel, [run]);
        }
    }

    const energy = runs.reduce((sum, run) => sum + run.energy, 0) || 1;
    const free = [...previous];
    const result: { candidate: Candidate; runs: Run[] }[] = [];

    for (const list of channels.values()) {
        for (const group of groupRuns(list, minRuns)) {
            const fingerprint = createFingerprint('', group);
            const known = free
                .filter(old => old.channel === fingerprint.channel)
                .map(old => ({ old, distance: distance(old, fingerprint.power, fingerprint.duration) }))
                .filter(entry => entry.distance <= 1)
                .sort((a, b) => a.distance - b.distance)[0]?.old;
            if (known) {
                free.splice(free.indexOf(known), 1);
            }
            fingerprint.id = known?.id ?? createId();

            const first = group.reduce((min, run) => Math.min(min, run.start), Infinity);
            const last = group.reduce((max, run) => Math.max(max, run.end), 0);
            const days = (last - first) / DAY_MS;
            const perDay = group.length / Math.max(1, days);
            const hours = new Array<number>(24).fill(0);
            group.forEach(run => hours[new Date(run.start).getHours()]++);
            const similar = devices
                .flatMap(device => device.fingerprints.map(f => ({ device, f })))
                .filter(entry => entry.f.channel === fingerprint.channel)
                .map(entry => ({ id: entry.device.id, distance: distance(entry.f, fingerprint.power) }))
                .filter(entry => entry.distance <= 1)
                .sort((a, b) => a.distance - b.distance)[0];

            result.push({
                candidate: {
                    ...fingerprint,
                    kinds: guessKinds(fingerprint, perDay, hours),
                    hints: hintsOf(fingerprint, days),
                    quality:
                        (1 - Math.exp(-group.length / 8)) *
                        Math.max(0.3, 1 - fingerprint.spread * 4) *
                        Math.min(1, 0.6 + days / 10),
                    first,
                    last,
                    perDay,
                    share: group.reduce((sum, run) => sum + run.energy, 0) / energy,
                    hours,
                    similarTo: similar?.id,
                },
                runs: group,
            });
        }
    }
    return result.sort((a, b) => b.candidate.share - a.candidate.share);
}
