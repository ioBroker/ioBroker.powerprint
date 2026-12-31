/** Answers of the instance, see src/lib/types.ts of the adapter */
export interface Fingerprint {
    id: string;
    channel: string;
    power: number;
    duration: number;
    durationMin: number;
    durationMax: number;
    energy: number;
    runs: number;
}

export interface Candidate extends Fingerprint {
    kinds: string[];
    hints: string[];
    quality: number;
    first: number;
    last: number;
    perDay: number;
    share: number;
    hours: number[];
    similarTo?: string;
}

export interface Device {
    id: string;
    name: string;
    /** Picture as data URL */
    icon?: string;
    fingerprints: Fingerprint[];
    totalWh: number;
    totalRuns: number;
    days: Record<string, { wh: number; runs: number }>;
    on: boolean;
    power: number;
    energyToday: number;
    runsToday: number;
    lastStart?: number;
    lastDuration?: number;
    confidence?: number;
}

export interface TracePoint {
    ts: number;
    total: number;
    recognized: number;
}

export interface Teaching {
    state: 'recording' | 'evaluating' | 'done' | 'none' | 'ambiguous';
    start: number;
    name?: string;
    deviceId?: string;
    icon?: string;
    groups?: { power: number; duration: number; runIds: string[] }[];
}

export interface Overview {
    status: {
        configured: boolean;
        alive: boolean;
        updateInterval: number;
        unknownRuns: number;
        runs: number;
        minRuns: number;
    };
    devices: Device[];
    candidates: Candidate[];
    ignored: Fingerprint[];
    teaching: Teaching | null;
    history: { running: boolean; progress: number; added?: number; empty?: string[]; error?: string };
    trace: TracePoint[];
}

export interface Run {
    id: string;
    channel: string;
    start: number;
    end: number;
    power: number;
    energy: number;
    deviceId?: string;
    ignoredId?: string;
    confidence?: number;
    manual?: boolean;
}

/** Which meters are recorded, see src/lib/recording.ts of the adapter */
export interface Recording {
    instance: string;
    alive: boolean;
    alternative?: string;
    meters: { id: string; name: string; metered: boolean; recorded: 'on' | 'coarse' | 'off' }[];
}

/** Name of a new device or ID of an existing one */
export type Target = { name: string; icon?: string } | { deviceId: string };

/** Sends a command to the instance and updates the page. Errors are shown to the user, the answer is null then */
export type Send = <T = object>(command: string, message?: object) => Promise<T | null>;
