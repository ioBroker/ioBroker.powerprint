import type { Circuit, CircuitSource } from './circuit';
import { replay, type RecordedValue } from './replay';
import type { RawRun } from './types';

const HOUR_MS = 3_600_000;
/** Length of one request */
const PART_MS = 6 * HOUR_MS;
/** Values of one request. If there are more, the rest is read with the next request */
const LIMIT = 20_000;

/** Reads the recorded values of one state, the oldest first */
export type ReadHistory = (
    id: string,
    start: number,
    end: number,
    limit: number,
) => Promise<{ ts: number; val: ioBroker.StateValue }[]>;

/** Recorded data as a source of runs */
export interface HistoryJob {
    /** A new circuit for every circuit of the instance */
    circuits: Circuit[];
    /** Start in ms */
    from: number;
    /** End in ms */
    to: number;
    /** Time between two evaluations in ms */
    stepMs: number;
    /** Reads the values */
    read: ReadHistory;
    /** Is called after every part with the progress from 0 to 1. The job ends if it returns false */
    progress: (share: number) => boolean;
}

async function readAll(source: CircuitSource, from: number, to: number, read: ReadHistory): Promise<RecordedValue[]> {
    const values: RecordedValue[] = [];
    let start = from;
    for (;;) {
        const part = await read(source.id, start, to, LIMIT);
        for (const { ts, val } of part) {
            // The databases also answer the values before and after the period
            if (ts >= start && ts < to && val !== null && val !== '' && Number.isFinite(Number(val))) {
                values.push({ id: source.id, ts, val: Number(val) });
            }
        }
        const last = part.length ? part[part.length - 1].ts : 0;
        if (part.length < LIMIT || last < start || last >= to) {
            return values;
        }
        start = last + 1;
    }
}

/**
 * Finds the runs in recorded data
 *
 * @param job The recorded data
 * @returns The runs of every circuit, the number of values and the IDs of the states without any value
 */
export async function learnFromHistory(
    job: HistoryJob,
): Promise<{ runs: Map<string, RawRun[]>; values: number; empty: string[] }> {
    const runs = new Map<string, RawRun[]>(job.circuits.map(circuit => [circuit.channel, []]));
    const empty = new Set(job.circuits.flatMap(circuit => circuit.sources.map(({ id }) => id)));
    let count = 0;
    for (let from = job.from; from < job.to; from += PART_MS) {
        const to = Math.min(job.to, from + PART_MS);
        for (const circuit of job.circuits) {
            const values: RecordedValue[] = [];
            for (const source of circuit.sources) {
                for (const value of await readAll(source, from, to, job.read)) {
                    values.push(value);
                    empty.delete(source.id);
                }
            }
            count += values.length;
            values.sort((a, b) => a.ts - b.ts);
            runs.get(circuit.channel)!.push(...replay(circuit, values, from, to, job.stepMs));
        }
        if (!job.progress((to - job.from) / (job.to - job.from))) {
            break;
        }
    }
    return { runs, values: count, empty: [...empty] };
}
