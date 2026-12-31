import type { Edge, OpenRise, RawRun } from './types';

/** A fall that did not match a rise yet: maybe the first half of a bigger consumer */
interface OpenFall {
    ts: number;
    power: number;
}

/** The report of a metered consumer that arrived before or after the one of the main meter */
interface Echo {
    ts: number;
    delta: number;
}

/** Lowest level of the circuit within one hour */
interface Floor {
    hour: number;
    ts: number;
    level: number;
}

/** What one step changed */
export interface PairResult {
    /** A consumer was switched on */
    opened?: OpenRise;
    /** Finished runs */
    closed: RawRun[];
    /** Rises that are given up without a run */
    dropped: OpenRise[];
}

/** How long the main meter and a metered consumer may report the same step apart from each other */
const ECHO_MS = 180_000;
const HOUR_MS = 3_600_000;
/** Costs of an older consumer if a newer one fits too: most of the time the end of the older one was missed */
const OLDER_COSTS = 0.06;

/** Combines steps up and down to runs */
export class RunPairer {
    private nextId = 1;
    private rises: OpenRise[] = [];
    private falls: OpenFall[] = [];
    private echoes: Echo[] = [];
    private floors: Floor[] = [];

    /**
     * @param minStep Smallest step in W that counts
     * @param tolerance Allowed relative difference between the step up and the step down
     * @param maxRunMs Longest possible run
     * @param penalty Additional costs (0 to 0.1) if it is improbable that this rise ends now
     */
    constructor(
        private readonly minStep: number,
        private readonly tolerance: number,
        private readonly maxRunMs: number,
        private readonly penalty: (rise: OpenRise, now: number) => number = () => 0,
    ) {}

    /** The consumers that are on now */
    get open(): readonly OpenRise[] {
        return this.rises;
    }

    /**
     * Gives up all open consumers, e.g. after a gap in the data
     *
     * @returns The consumers that were open
     */
    reset(): OpenRise[] {
        const dropped = this.rises;
        this.rises = [];
        this.falls = [];
        this.echoes = [];
        this.floors = [];
        return dropped;
    }

    /**
     * Evaluates the next step
     *
     * @param edge The step
     * @returns What the step changed
     */
    push(edge: Edge): PairResult {
        const result: PairResult = { closed: [], dropped: this.expire(edge.ts) };
        // The level before the step
        this.updateFloor(edge.ts - 1, edge.level - edge.delta);

        if (this.isEcho(edge)) {
            // Only the metered consumer changed here, so the step belongs to it and not to an unknown consumer
            const rise = edge.delta < 0 ? this.nearest(-edge.delta, 0.3) : undefined;
            if (rise) {
                this.remove(rise);
                result.dropped.push(rise);
            } else if (!this.removeFall(edge.delta)) {
                this.echoes.push({ ts: edge.ts, delta: edge.delta });
            }
            return result;
        }

        const echo = this.echoes.findIndex(e => e.delta * edge.delta < 0 && this.fits(-e.delta, edge.delta, 0.3));
        if (echo >= 0) {
            this.echoes.splice(echo, 1);
            return result;
        }

        if (edge.delta > 0) {
            result.opened = {
                id: this.nextId++,
                ts: edge.ts,
                power: edge.delta,
                inrush: Math.max(1, edge.peak / edge.delta),
            };
            this.rises.push(result.opened);
        } else {
            result.closed = this.close(edge.ts, -edge.delta);
        }

        result.dropped.push(...this.dropImpossible(edge.level));
        this.updateFloor(edge.ts, edge.level);
        return result;
    }

    private updateFloor(ts: number, level: number): void {
        const hour = Math.floor(ts / HOUR_MS);
        const last = this.floors[this.floors.length - 1];
        if (last?.hour !== hour) {
            this.floors.push({ hour, ts, level });
            this.floors = this.floors.filter(floor => floor.hour > hour - 24);
        } else if (level < last.level) {
            last.ts = ts;
            last.level = level;
        }
    }

    private isEcho(edge: Edge): boolean {
        return edge.delta * edge.meteredDelta < 0 && Math.abs(edge.meteredDelta) >= Math.abs(edge.delta) * 0.5;
    }

    private fits(a: number, b: number, tolerance = this.tolerance): boolean {
        const difference = Math.abs(a - b);
        const biggest = Math.max(Math.abs(a), Math.abs(b));
        return difference <= biggest * tolerance || difference <= this.minStep * 0.5;
    }

    private nearest(power: number, tolerance: number): OpenRise | undefined {
        return this.rises
            .filter(rise => this.fits(rise.power, power, tolerance))
            .sort((a, b) => Math.abs(a.power - power) - Math.abs(b.power - power))[0];
    }

    private remove(rise: OpenRise): void {
        this.rises = this.rises.filter(r => r !== rise);
    }

    private removeFall(power: number): boolean {
        const index = this.falls.findIndex(fall => this.fits(fall.power, power, 0.3));
        if (index >= 0) {
            this.falls.splice(index, 1);
        }
        return index >= 0;
    }

    private close(ts: number, power: number): RawRun[] {
        // One consumer was switched off
        let best: OpenRise | undefined;
        let bestCost = Infinity;
        let newer = 0;
        for (let i = this.rises.length - 1; i >= 0; i--) {
            const rise = this.rises[i];
            if (this.fits(rise.power, power)) {
                const cost =
                    Math.abs(rise.power - power) / Math.max(rise.power, power) +
                    this.penalty(rise, ts) +
                    newer * OLDER_COSTS;
                newer++;
                if (cost < bestCost) {
                    best = rise;
                    bestCost = cost;
                }
            }
        }
        if (best) {
            this.remove(best);
            return [this.run(best, best.ts, ts, (best.power + power) / 2)];
        }

        // Two consumers were switched off together
        for (let i = 0; i < this.rises.length; i++) {
            for (let j = i + 1; j < this.rises.length; j++) {
                const [a, b] = [this.rises[i], this.rises[j]];
                if (this.fits(a.power + b.power, power)) {
                    this.remove(a);
                    this.remove(b);
                    return [this.run(a, a.ts, ts, a.power), this.run(b, b.ts, ts, b.power)];
                }
            }
        }

        // Two consumers were switched on together, the first one was switched off before
        for (const fall of this.falls) {
            const rise = this.rises.find(r => r.ts < fall.ts && this.fits(r.power, fall.power + power));
            if (rise) {
                this.remove(rise);
                this.falls = this.falls.filter(f => f !== fall);
                return [this.run(rise, rise.ts, fall.ts, fall.power), this.run(rise, rise.ts, ts, power)];
            }
        }

        // Motors need more power at the start than at the end
        const rise = this.nearest(power, Math.min(0.25, this.tolerance * 2));
        if (rise) {
            this.remove(rise);
            return [this.run(rise, rise.ts, ts, (rise.power + power) / 2)];
        }

        this.falls.push({ ts, power });
        return [];
    }

    private run(rise: OpenRise, start: number, end: number, power: number): RawRun {
        return { start, end, power, inrush: rise.inrush, riseId: rise.id };
    }

    /**
     * The consumers that were switched on after the lowest level of the last day cannot need more than the difference
     * to this level. If they do, the end of one of them was missed.
     *
     * @param level The present level of the circuit
     */
    private dropImpossible(level: number): OpenRise[] {
        const dropped: OpenRise[] = [];
        if (!this.floors.length) {
            return dropped;
        }
        const floor = this.floors.reduce((a, b) => (b.level < a.level ? b : a));
        for (;;) {
            const rises = this.rises.filter(rise => rise.ts > floor.ts);
            if (!rises.length) {
                return dropped;
            }
            const sum = rises.reduce((total, rise) => total + rise.power, 0);
            // Falls without a run are parts of the consumers that are still open
            const parts = this.falls.reduce((total, fall) => total + (fall.ts > rises[0].ts ? fall.power : 0), 0);
            const excess = sum - parts - (level - floor.level);
            if (excess <= Math.max(this.minStep, sum * 0.15)) {
                return dropped;
            }
            const rise = rises.reduce((a, b) => (Math.abs(b.power - excess) < Math.abs(a.power - excess) ? b : a));
            this.remove(rise);
            dropped.push(rise);
        }
    }

    private expire(now: number): OpenRise[] {
        const oldest = now - this.maxRunMs;
        const dropped = this.rises.filter(rise => rise.ts < oldest);
        this.rises = this.rises.filter(rise => rise.ts >= oldest);
        this.falls = this.falls.filter(fall => fall.ts >= oldest);
        this.echoes = this.echoes.filter(echo => echo.ts >= now - ECHO_MS);
        return dropped;
    }
}
