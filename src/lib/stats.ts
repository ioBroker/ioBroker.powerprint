/**
 * Quantile of a list of numbers
 *
 * @param values The numbers in any order
 * @param q The quantile, 0 to 1
 * @returns The interpolated quantile, 0 for an empty list
 */
export function quantile(values: number[], q: number): number {
    if (!values.length) {
        return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const pos = (sorted.length - 1) * q;
    const low = Math.floor(pos);
    const high = Math.ceil(pos);
    return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

/**
 * Median of a list of numbers
 *
 * @param values The numbers in any order
 * @returns The median, 0 for an empty list
 */
export function median(values: number[]): number {
    return quantile(values, 0.5);
}

/**
 * Robust relative spread of positive numbers: the scaled median deviation of their logarithms
 *
 * @param values The numbers in any order
 * @returns The spread, e.g. 0.05 for about 5 %
 */
export function relativeSpread(values: number[]): number {
    const logs = values.map(value => Math.log(value));
    const center = median(logs);
    return 1.4826 * median(logs.map(value => Math.abs(value - center)));
}

/**
 * Local day of a time
 *
 * @param ts The time in ms
 * @returns The day as YYYY-MM-DD
 */
export function dayOf(ts: number): string {
    const date = new Date(ts);
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}
