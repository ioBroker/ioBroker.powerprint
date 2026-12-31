import { type PairResult, RunPairer } from './runPairer';
import { median } from './stats';
import { StepDetector } from './stepDetector';
import type { OpenRise, Sample } from './types';

/** One state that is part of the power of a circuit */
export interface CircuitSource {
    /** ID of the state */
    id: string;
    /** 1 or -1, multiplied by 1000 if the state is in kW */
    factor: number;
    /** The state is the power of a consumer with its own meter */
    metered: boolean;
    /** The state is the main meter. Without its value there is no power of the circuit */
    main: boolean;
}

/** Settings of the detection */
export interface DetectionOptions {
    /** Smallest step in W that counts */
    minStep: number;
    /** How long the power must be steady after a step in ms */
    settleMs: number;
    /** Allowed relative difference between the step up and the step down */
    tolerance: number;
    /** Longest possible run in ms */
    maxRunMs: number;
}

/** Without a new value of the main meter for this time the circuit starts again */
export const GAP_MS = 30 * 60_000;
const MAX_SETTLE_MS = 60_000;

/** The power of the whole house or of one phase, put together from several states */
export class Circuit {
    readonly detector: StepDetector;
    readonly pairer: RunPairer;
    private readonly values = new Map<string, number>();
    private readonly intervals: number[] = [];
    private lastMain = 0;
    private interval = 0;

    /**
     * @param channel total, L1, L2 or L3
     * @param sources The states of the circuit
     * @param options Settings of the detection
     * @param penalty Costs for the end of a run at this time, see RunPairer
     */
    constructor(
        readonly channel: string,
        readonly sources: CircuitSource[],
        private readonly options: DetectionOptions,
        penalty?: (rise: OpenRise, now: number) => number,
    ) {
        this.detector = new StepDetector(options.minStep, options.settleMs);
        this.pairer = new RunPairer(options.minStep, options.tolerance, options.maxRunMs, penalty);
    }

    /** Typical time between two values of the main meter in ms, 0 if it is not known yet */
    get updateInterval(): number {
        return this.interval;
    }

    /** Time of the last value of the main meter in ms */
    get lastUpdate(): number {
        return this.lastMain;
    }

    /**
     * Takes over a new value of a state
     *
     * @param id ID of the state
     * @param value The value in the unit of the state
     * @param ts Time of the value in ms
     */
    setValue(id: string, value: number, ts: number): void {
        const source = this.sources.find(s => s.id === id);
        if (!source || !Number.isFinite(value)) {
            return;
        }
        this.values.set(id, value * source.factor);
        if (source.main) {
            const elapsed = ts - this.lastMain;
            if (this.lastMain && elapsed > 200 && elapsed < GAP_MS) {
                this.intervals.push(elapsed);
                if (this.intervals.length > 40) {
                    this.intervals.shift();
                }
                this.interval = median(this.intervals);
                // A slow meter shows a step in several parts, so wait for at least one more value
                this.detector.settleMs = Math.min(MAX_SETTLE_MS, Math.max(this.options.settleMs, this.interval * 1.5));
            }
            this.lastMain = Math.max(this.lastMain, ts);
        }
    }

    /**
     * The present power
     *
     * @param ts Time in ms
     * @returns The sample, null as long as the main meter has no value
     */
    sample(ts: number): Sample | null {
        let sum = 0;
        let metered = 0;
        for (const source of this.sources) {
            const value = this.values.get(source.id);
            if (value === undefined) {
                if (source.main) {
                    return null;
                }
            } else if (source.metered) {
                metered += value;
            } else {
                sum += value;
            }
        }
        return { ts, residual: sum - metered, metered };
    }

    /**
     * Evaluates the present power. Must be called regularly, also without new values
     *
     * @param ts Time in ms
     * @returns The sample and what has changed, null without a value of the main meter
     */
    evaluate(ts: number): { sample: Sample; result: PairResult | null } | null {
        const sample = this.sample(ts);
        if (!sample) {
            return null;
        }
        if (ts - this.lastMain > GAP_MS) {
            this.detector.reset();
            return { sample, result: { closed: [], dropped: this.pairer.reset() } };
        }
        const edge = this.detector.push(sample);
        return { sample, result: edge ? this.pairer.push(edge) : null };
    }
}
