import type { Circuit } from './circuit';
import type { RawRun } from './types';

/** A recorded value */
export interface RecordedValue {
    /** ID of the state */
    id: string;
    /** Time in ms */
    ts: number;
    /** Value in the unit of the state */
    val: number;
}

/**
 * Sends recorded values through a circuit as if they came in now
 *
 * @param circuit A circuit only for this purpose. It keeps its state, so the next period can follow
 * @param values The values of all states of the circuit, sorted by the time
 * @param from Start of the period in ms
 * @param to End of the period in ms
 * @param stepMs Time between two evaluations
 * @returns The runs that ended in the period
 */
export function replay(circuit: Circuit, values: RecordedValue[], from: number, to: number, stepMs: number): RawRun[] {
    const runs: RawRun[] = [];
    let next = 0;
    for (let ts = from; ts < to; ts += stepMs) {
        while (next < values.length && values[next].ts <= ts) {
            circuit.setValue(values[next].id, values[next].val, values[next].ts);
            next++;
        }
        const evaluated = circuit.evaluate(ts);
        if (evaluated?.result) {
            runs.push(...evaluated.result.closed);
        }
    }
    return runs;
}
