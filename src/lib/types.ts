/** One evaluated moment of a circuit */
export interface Sample {
    /** Time in ms */
    ts: number;
    /** Power without the metered consumers in W */
    residual: number;
    /** Sum of the metered consumers in W */
    metered: number;
}

/** A lasting change of the power level */
export interface Edge {
    /** Time at which the power left the old level */
    ts: number;
    /** Height of the step in W, positive if something was switched on */
    delta: number;
    /** Level after the step in W */
    level: number;
    /** Highest power above the old level during the transition in W */
    peak: number;
    /** Change of the metered consumers during the step in W */
    meteredDelta: number;
}

/** A consumer that was switched on and is not switched off yet */
export interface OpenRise {
    /** Unique number of the rise */
    id: number;
    /** Start in ms */
    ts: number;
    /** Height of the step in W */
    power: number;
    /** Highest power divided by the height of the step */
    inrush: number;
}

/** A finished run: something was on from start to end */
export interface RawRun {
    /** Start in ms */
    start: number;
    /** End in ms */
    end: number;
    /** Average power in W */
    power: number;
    /** Highest power at the start divided by the power of the step */
    inrush: number;
    /** The rise that started the run */
    riseId: number;
}

/** A stored run */
export interface Run {
    /** Unique ID */
    id: string;
    /** Circuit: total, L1, L2 or L3 */
    channel: string;
    /** Start in ms */
    start: number;
    /** End in ms */
    end: number;
    /** Average power in W */
    power: number;
    /** Highest power at the start divided by the power of the step */
    inrush: number;
    /** Consumed energy in Wh */
    energy: number;
    /** The confirmed device */
    deviceId?: string;
    /** The fingerprint of the device that matched */
    fingerprintId?: string;
    /** The ignored fingerprint this run belongs to */
    ignoredId?: string;
    /** How sure the assignment is, 0 to 1 */
    confidence?: number;
    /** The user assigned the run by hand */
    manual?: boolean;
    /** The energy of the run is part of the counters of the device */
    booked?: boolean;
    /** The run was found in recorded data */
    history?: boolean;
}

/** What the runs of one kind have in common */
export interface Fingerprint {
    /** Unique ID */
    id: string;
    /** Circuit: total, L1, L2 or L3 */
    channel: string;
    /** Typical power in W */
    power: number;
    /** Relative spread of the power (robust standard deviation) */
    spread: number;
    /** Typical duration in s */
    duration: number;
    /** Short runs (10 % quantile) in s */
    durationMin: number;
    /** Long runs (90 % quantile) in s */
    durationMax: number;
    /** Typical peak at the start divided by the power */
    inrush: number;
    /** Typical energy of a run in Wh */
    energy: number;
    /** Number of runs it was learned from */
    runs: number;
}

/** What one device consumed on one day */
export interface DayTotal {
    /** Energy in Wh */
    wh: number;
    /** Number of runs */
    runs: number;
}

/** A confirmed device */
export interface Device {
    /** ID, also part of the object IDs. It never changes */
    id: string;
    /** Name given by the user */
    name: string;
    /** Picture as data URL, also common.icon of the device object */
    icon?: string;
    /** Fingerprints of the device. A device with a program has several */
    fingerprints: Fingerprint[];
    /** Energy since the device was confirmed in Wh */
    totalWh: number;
    /** Number of runs since the device was confirmed */
    totalRuns: number;
    /** Energy and runs per local day (YYYY-MM-DD) */
    days: Record<string, DayTotal>;
    /** When the device was confirmed in ms */
    created: number;
}

/** A new device with its name or the ID of an existing one */
export interface DeviceTarget {
    /** Name of the new device */
    name?: string;
    /** ID of the existing device */
    deviceId?: string;
    /** Picture as data URL */
    icon?: string;
}

/** What kind of consumer it could be */
export type ConsumerKind =
    | 'fridge'
    | 'kettle'
    | 'microwave'
    | 'coffee'
    | 'oven'
    | 'washing'
    | 'dryer'
    | 'waterHeater'
    | 'heatPump'
    | 'evCharger'
    | 'pump'
    | 'light'
    | 'vacuum'
    | 'heater';

/** Why the user should look twice at a candidate */
export type CandidateHint = 'fewRuns' | 'shortObservation' | 'wideSpread' | 'weakSignal';

/** A group of similar runs that is not confirmed yet */
export interface Candidate extends Fingerprint {
    /** Possible kinds, the most probable first */
    kinds: ConsumerKind[];
    /** Warnings for the user */
    hints: CandidateHint[];
    /** How convincing the group is, 0 to 1 */
    quality: number;
    /** First run in ms */
    first: number;
    /** End of the last run in ms */
    last: number;
    /** Runs per day */
    perDay: number;
    /** Share of the energy of all unknown runs, 0 to 1 */
    share: number;
    /** Runs that started in every hour of the day */
    hours: number[];
    /** Confirmed device with nearly the same power */
    similarTo?: string;
}

/** Everything that is stored on disk */
export interface Model {
    /** Version of the format */
    version: 1;
    /** Confirmed devices */
    devices: Device[];
    /** Fingerprints that the user does not want to see */
    ignored: Fingerprint[];
    /** All runs of the last weeks, sorted by the end */
    runs: Run[];
    /** ID and position of the last candidates, so that their IDs stay the same */
    candidates: Fingerprint[];
}
