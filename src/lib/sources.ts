import type { CircuitSource } from './circuit';

/** What a state measures */
export type SourceKind = 'consumption' | 'grid' | 'gridExport' | 'production' | 'batteryDischarge' | 'batteryCharge';

/** One row of the table of the sources */
export interface SourceRow {
    /** The row is used */
    enabled: boolean;
    /** Name for the user */
    name: string;
    /** ID of the state */
    oid: string;
    /** What the state measures */
    kind: SourceKind;
    /** Circuit: total, L1, L2 or L3 */
    phase: string;
}

/** One row of the table of the metered consumers */
export interface MeteredRow {
    /** The row is used */
    enabled: boolean;
    /** Name for the user */
    name: string;
    /** ID of the state */
    oid: string;
    /** Circuit: total, L1, L2 or L3 */
    phase: string;
}

const SIGN: Record<SourceKind, 1 | -1> = {
    consumption: 1,
    grid: 1,
    gridExport: -1,
    production: 1,
    batteryDischarge: 1,
    batteryCharge: -1,
};

/**
 * Factor to get W out of the unit of a state
 *
 * @param unit Unit of the state
 * @returns The factor
 */
export function unitFactor(unit: string | undefined): number {
    switch (unit?.trim()) {
        case 'kW':
        case 'KW':
            return 1000;
        case 'MW':
            return 1_000_000;
        case 'mW':
            return 0.001;
        default:
            return 1;
    }
}

/**
 * Puts the states of the settings together to circuits
 *
 * @param sources Table of the sources
 * @param metered Table of the metered consumers
 * @param units Unit of every state
 * @returns The states of every circuit. Circuits without a main meter are left out
 */
export function buildCircuits(
    sources: SourceRow[],
    metered: MeteredRow[],
    units: Map<string, string | undefined>,
): Map<string, CircuitSource[]> {
    const circuits = new Map<string, CircuitSource[]>();
    const add = (phase: string, source: CircuitSource): void => {
        const list = circuits.get(phase || 'total') || [];
        // The same state twice would count twice
        if (!list.some(s => s.id === source.id)) {
            list.push(source);
        }
        circuits.set(phase || 'total', list);
    };
    for (const row of sources.filter(r => r.enabled && r.oid)) {
        add(row.phase, {
            id: row.oid,
            factor: (SIGN[row.kind] ?? 1) * unitFactor(units.get(row.oid)),
            metered: false,
            main: row.kind === 'consumption' || row.kind === 'grid',
        });
    }
    for (const row of metered.filter(r => r.enabled && r.oid)) {
        add(row.phase, { id: row.oid, factor: unitFactor(units.get(row.oid)), metered: true, main: false });
    }
    for (const [phase, list] of circuits) {
        if (!list.some(source => source.main)) {
            circuits.delete(phase);
        }
    }
    return circuits;
}

/**
 * Tells a value from a command. A value with ack=false is a command to an adapter and was not measured, unless the
 * adapter wrote it to its own state. Scripts often write their states without ack, and nobody would confirm them, so
 * these values count too
 *
 * @param id ID of the state
 * @param state Its value
 */
export function isMeasured(id: string, state: Pick<ioBroker.State, 'ack' | 'from'>): boolean {
    const owner = `system.adapter.${id.split('.', 2).join('.')}`;
    return state.ack || state.from === owner || /^(0_userdata|javascript|alias)\./.test(id);
}
