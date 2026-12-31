import type { ConsumerKind, Fingerprint } from './types';

/** Typical values of a kind of consumer */
interface KindRule {
    kind: ConsumerKind;
    /** Power in W */
    power: [number, number];
    /** Duration of one run in s */
    duration: [number, number];
    /** Runs per day */
    perDay: [number, number];
    /** Runs also at night: true = must, false = improbable */
    night?: boolean;
}

const MINUTE = 60;
const HOUR = 3600;

const RULES: KindRule[] = [
    { kind: 'fridge', power: [40, 250], duration: [5 * MINUTE, 90 * MINUTE], perDay: [8, 60], night: true },
    { kind: 'pump', power: [25, 1200], duration: [MINUTE, 6 * HOUR], perDay: [3, 100], night: true },
    { kind: 'light', power: [20, 400], duration: [2 * MINUTE, 8 * HOUR], perDay: [0.3, 15], night: false },
    { kind: 'kettle', power: [1500, 3200], duration: [40, 7 * MINUTE], perDay: [0.3, 15], night: false },
    { kind: 'microwave', power: [800, 1700], duration: [20, 12 * MINUTE], perDay: [0.2, 10], night: false },
    { kind: 'coffee', power: [900, 1700], duration: [10, 10 * MINUTE], perDay: [0.5, 40], night: false },
    { kind: 'vacuum', power: [400, 1400], duration: [3 * MINUTE, HOUR], perDay: [0.1, 2], night: false },
    { kind: 'oven', power: [1800, 3700], duration: [30, 25 * MINUTE], perDay: [0.3, 40], night: false },
    { kind: 'washing', power: [1700, 2500], duration: [4 * MINUTE, 40 * MINUTE], perDay: [0.2, 6], night: false },
    { kind: 'dryer', power: [500, 3000], duration: [20 * MINUTE, 3 * HOUR], perDay: [0.1, 3], night: false },
    { kind: 'waterHeater', power: [1500, 6500], duration: [5 * MINUTE, 6 * HOUR], perDay: [0.5, 8] },
    { kind: 'heater', power: [500, 3000], duration: [3 * MINUTE, 10 * HOUR], perDay: [0.5, 60] },
    { kind: 'heatPump', power: [600, 5000], duration: [10 * MINUTE, 20 * HOUR], perDay: [1, 30], night: true },
    { kind: 'evCharger', power: [1300, 22_500], duration: [HOUR, 14 * HOUR], perDay: [0.05, 2] },
];

/**
 * How well a value lies inside of a range on a logarithmic scale
 *
 * @param value The value
 * @param range Lower and upper limit
 * @returns 1 in the middle, about 0.6 at the limits, falling to 0 outside
 */
function inRange(value: number, range: [number, number]): number {
    const center = (Math.log(range[0]) + Math.log(range[1])) / 2;
    const half = (Math.log(range[1]) - Math.log(range[0])) / 2;
    const x = (Math.log(Math.max(value, 0.001)) - center) / half;
    return Math.exp(-0.5 * x ** 4);
}

/**
 * Guesses what kind of consumer it is, only from typical values and without any service
 *
 * @param fingerprint The fingerprint
 * @param perDay Runs per day
 * @param hours Runs that started in every hour of the day
 * @returns Up to three kinds, the most probable first
 */
export function guessKinds(fingerprint: Fingerprint, perDay: number, hours: number[]): ConsumerKind[] {
    const all = hours.reduce((sum, count) => sum + count, 0) || 1;
    // 5 of 24 hours, so about 0.2 if the time of the day does not matter
    const nightShare = hours.slice(0, 5).reduce((sum, count) => sum + count, 0) / all;

    return RULES.map(rule => {
        let score =
            inRange(fingerprint.power, rule.power) *
            inRange(fingerprint.duration, rule.duration) *
            inRange(perDay, rule.perDay);
        if (rule.night === true) {
            score *= Math.min(1, 0.2 + nightShare * 5);
        } else if (rule.night === false) {
            score *= Math.max(0.2, 1 - nightShare * 4);
        }
        return { kind: rule.kind, score };
    })
        .filter(entry => entry.score > 0.25)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map(entry => entry.kind);
}
