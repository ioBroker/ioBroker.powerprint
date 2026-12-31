// Helper for the tests: named like a test, so that it does not get into the build
import type { RecordedValue } from './replay';

/** A consumer of the simulated house */
export interface SimulatedConsumer {
    /** Power in W */
    power: number;
    /** Pairs of start and end in s after the beginning */
    runs: [number, number][];
    /** Highest power at the start divided by the power */
    inrush?: number;
}

/**
 * Pseudo random numbers, so that every test run sees the same house
 *
 * @param seed Any number
 * @returns Function that returns the next number between 0 and 1
 */
export function randomizer(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

/**
 * Power of a house as a meter would report it
 *
 * @param id ID of the state of the meter
 * @param start Beginning in ms
 * @param seconds Length in s
 * @param interval Time between two values of the meter in s
 * @param consumers The consumers
 * @param base Power that is always needed in W
 * @param noise Highest random deviation in W
 * @param random Source of the random numbers
 * @returns The values of the meter
 */
export function simulate(
    id: string,
    start: number,
    seconds: number,
    interval: number,
    consumers: SimulatedConsumer[],
    base: number,
    noise: number,
    random: () => number,
): RecordedValue[] {
    const values: RecordedValue[] = [];
    for (let s = 0; s < seconds; s += interval) {
        let sum = base + (random() - 0.5) * 2 * noise;
        for (const consumer of consumers) {
            const run = consumer.runs.find(([from, to]) => s >= from && s < to);
            if (run) {
                sum += s - run[0] < 2 ? consumer.power * (consumer.inrush ?? 1) : consumer.power;
            }
        }
        values.push({ id, ts: start + s * 1000, val: Math.round(sum * 10) / 10 });
    }
    return values;
}
