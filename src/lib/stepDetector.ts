import { median } from './stats';
import type { Edge, Sample } from './types';

/** After this time an unsteady power is taken as the new level */
const MAX_TRANSITION_MS = 90_000;
/** Time constant with which the level follows a slow drift */
const DRIFT_MS = 30_000;

/** Finds lasting steps in the power of one circuit */
export class StepDetector {
    private level: number | undefined;
    private meteredLevel = 0;
    private lastTs = 0;
    private pending: Sample[] = [];

    /**
     * @param minStep Smallest step in W that counts
     * @param settleMs How long the power must be steady after a step
     */
    constructor(
        private readonly minStep: number,
        public settleMs: number,
    ) {}

    /** The present steady level in W, undefined before the first sample */
    get steadyLevel(): number | undefined {
        return this.level;
    }

    /** Forgets everything, e.g. after a gap in the data */
    reset(): void {
        this.level = undefined;
        this.pending = [];
    }

    /**
     * Evaluates the next sample
     *
     * @param sample The sample, newer than the last one
     * @returns The step, if one was completed with this sample
     */
    push(sample: Sample): Edge | null {
        const level = this.level;
        if (level === undefined) {
            this.level = sample.residual;
            this.meteredLevel = sample.metered;
            this.lastTs = sample.ts;
            return null;
        }

        const elapsed = sample.ts - this.lastTs;
        this.lastTs = sample.ts;

        if (!this.pending.length && Math.abs(sample.residual - level) <= this.tolerance(level)) {
            const weight = 1 - Math.exp(-elapsed / DRIFT_MS);
            this.level = level + (sample.residual - level) * weight;
            this.meteredLevel = sample.metered;
            return null;
        }

        this.pending.push(sample);
        const steady = this.steadyTail();
        if (steady) {
            return this.finish(level, steady.reduce((sum, s) => sum + s.residual, 0) / steady.length);
        }
        if (sample.ts - this.pending[0].ts > Math.max(MAX_TRANSITION_MS, this.settleMs * 3)) {
            const tail = this.pending.slice(Math.floor(this.pending.length / 2));
            return this.finish(level, median(tail.map(s => s.residual)));
        }
        return null;
    }

    private tolerance(level: number): number {
        return Math.max(this.minStep * 0.4, Math.abs(level) * 0.025);
    }

    /** The newest samples, if they were steady for long enough */
    private steadyTail(): Sample[] | null {
        const newest = this.pending[this.pending.length - 1];
        const tolerance = this.tolerance(newest.residual);
        let min = newest.residual;
        let max = newest.residual;
        for (let i = this.pending.length - 1; i >= 0; i--) {
            const sample = this.pending[i];
            min = Math.min(min, sample.residual);
            max = Math.max(max, sample.residual);
            if (max - min > tolerance) {
                return null;
            }
            if (newest.ts - sample.ts >= this.settleMs) {
                return this.pending.slice(i);
            }
        }
        return null;
    }

    private finish(oldLevel: number, newLevel: number): Edge | null {
        const first = this.pending[0];
        const newest = this.pending[this.pending.length - 1];
        const peak = this.pending.reduce((max, s) => Math.max(max, s.residual), newLevel) - oldLevel;
        const meteredDelta = newest.metered - this.meteredLevel;
        this.level = newLevel;
        this.meteredLevel = newest.metered;
        this.pending = [];

        const delta = newLevel - oldLevel;
        if (Math.abs(delta) < this.minStep) {
            return null;
        }
        return { ts: first.ts, delta, level: newLevel, peak, meteredDelta };
    }
}
