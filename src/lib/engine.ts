import { randomBytes } from 'node:crypto';
import type { PairResult } from './runPairer';
import { createFingerprint, distance } from './fingerprint';
import { findCandidates, groupRuns } from './learner';
import { dayOf } from './stats';
import type { Candidate, Device, DeviceTarget, Fingerprint, Model, OpenRise, RawRun, Run } from './types';

const DAY_MS = 86_400_000;
/** Limits the memory and the time for learning */
const MAX_RUNS = 10_000;
/** Days of the energy per day that are kept */
const MAX_DAYS = 800;
/** Icons are part of the objects and of every answer to the admin tab */
const MAX_ICON_LENGTH = 100_000;

/** Settings of the recognition */
export interface EngineOptions {
    /** Shorter runs are ignored, in ms */
    minRunMs: number;
    /** Smallest number of runs of a candidate */
    minRuns: number;
    /** How long runs are kept */
    retentionDays: number;
}

/** A device that is on now */
export interface ActiveDevice {
    /** ID of the device */
    deviceId: string;
    /** ID of the fingerprint that matched */
    fingerprintId: string;
    /** Power in W */
    power: number;
    /** Start in ms */
    since: number;
    /** 0 to 1 */
    confidence: number;
}

/** Result of a comparison with all fingerprints */
interface Match {
    deviceId?: string;
    ignoredId?: string;
    fingerprint: Fingerprint;
    confidence: number;
}

/** What the devices of a result of the detection have to be updated for */
export interface EngineChange {
    /** Devices that were switched on or off or that got a run */
    devices: Set<string>;
    /** New runs */
    runs: Run[];
}

/** Periods for the energy of a device */
export type Period = 'day' | 'week' | 'month' | 'quarter' | 'year';

/** An error the user can do something about */
export class EngineError extends Error {
    /**
     * @param reason Code of the error, e.g. NOT_FOUND
     * @param message Text for the user
     */
    constructor(
        readonly reason: string,
        message: string,
    ) {
        super(message);
    }
}

/**
 * Creates an empty model
 *
 * @returns The model
 */
export function emptyModel(): Model {
    return { version: 1, devices: [], ignored: [], runs: [], candidates: [] };
}

function createId(): string {
    return randomBytes(5).toString('hex');
}

/** Knows the devices, recognizes their runs and finds new ones */
export class Engine {
    private readonly active = new Map<string, ActiveDevice>();
    private groups: { candidate: Candidate; runs: Run[] }[] = [];
    private dirty = true;

    /**
     * @param model The stored model, it is changed by the engine
     * @param options Settings of the recognition
     */
    constructor(
        readonly model: Model,
        private readonly options: EngineOptions,
    ) {}

    // ---------- recognition ----------

    /** All devices that are on now */
    get activeDevices(): ActiveDevice[] {
        return [...this.active.values()];
    }

    /**
     * Recognizes consumers that are switched on. Those that are already recognized stay as they are
     *
     * @param channel The circuit
     * @param rises Steps up that have no end yet
     * @returns IDs of the devices that were switched on
     */
    switchOn(channel: string, rises: readonly OpenRise[]): string[] {
        const switched: string[] = [];
        for (const rise of rises) {
            const key = this.key(channel, rise.id);
            if (!this.active.has(key)) {
                const busy = new Set([...this.active.values()].map(a => a.fingerprintId));
                const match = this.match(channel, rise.power, undefined, busy);
                if (match?.deviceId) {
                    this.active.set(key, {
                        deviceId: match.deviceId,
                        fingerprintId: match.fingerprint.id,
                        power: rise.power,
                        since: rise.ts,
                        confidence: match.confidence,
                    });
                    switched.push(match.deviceId);
                }
            }
        }
        return switched;
    }

    /**
     * Takes over what the detection has found
     *
     * @param channel The circuit
     * @param result The result of the detection
     * @returns What has changed
     */
    apply(channel: string, result: PairResult): EngineChange {
        const change: EngineChange = { devices: new Set(), runs: [] };

        if (result.opened) {
            this.switchOn(channel, [result.opened]).forEach(id => change.devices.add(id));
        }
        for (const riseId of [...result.closed.map(run => run.riseId), ...result.dropped.map(rise => rise.id)]) {
            const key = this.key(channel, riseId);
            const active = this.active.get(key);
            if (active) {
                this.active.delete(key);
                change.devices.add(active.deviceId);
            }
        }
        for (const raw of result.closed) {
            const run = this.addRun(channel, raw, false);
            if (run) {
                change.runs.push(run);
                if (run.deviceId) {
                    change.devices.add(run.deviceId);
                }
            }
        }
        return change;
    }

    /**
     * Switches devices off whose end was missed: they are on much longer than ever before
     *
     * @param now The time in ms
     * @returns IDs of the devices
     */
    expire(now: number): string[] {
        const expired: string[] = [];
        for (const [key, active] of this.active) {
            const fingerprint = this.fingerprint(active.deviceId, active.fingerprintId);
            const longest = Math.max(1800, (fingerprint?.durationMax ?? 0) * 4) * 1000;
            if (now - active.since > longest) {
                this.active.delete(key);
                expired.push(active.deviceId);
            }
        }
        return expired;
    }

    /**
     * Costs for the end of a run now, for the choice between consumers of the same power
     *
     * @param channel The circuit
     * @param rise The consumer that is on
     * @param now The time in ms
     * @returns 0 to 0.1
     */
    endPenalty(channel: string, rise: OpenRise, now: number): number {
        const active = this.active.get(this.key(channel, rise.id));
        const fingerprint = active && this.fingerprint(active.deviceId, active.fingerprintId);
        if (!fingerprint) {
            return 0.03;
        }
        const duration = (now - rise.ts) / 1000;
        return Math.min(0.1, distance(fingerprint, fingerprint.power, duration) * 0.05);
    }

    private key(channel: string, riseId: number): string {
        return `${channel}/${riseId}`;
    }

    private match(channel: string, power: number, duration?: number, exclude?: Set<string>): Match | null {
        const matches: { match: Match; distance: number }[] = [];
        const compare = (fingerprint: Fingerprint, owner: { deviceId?: string; ignoredId?: string }): void => {
            if (fingerprint.channel === channel && !exclude?.has(fingerprint.id)) {
                const value = distance(fingerprint, power, duration);
                if (value <= 1) {
                    matches.push({ match: { ...owner, fingerprint, confidence: 0 }, distance: value });
                }
            }
        };
        for (const device of this.model.devices) {
            device.fingerprints.forEach(fingerprint => compare(fingerprint, { deviceId: device.id }));
        }
        this.model.ignored.forEach(fingerprint => compare(fingerprint, { ignoredId: fingerprint.id }));
        if (!matches.length) {
            return null;
        }
        matches.sort((a, b) => a.distance - b.distance);
        const best = matches[0];
        const weight = (value: number): number => Math.exp(-2 * value * value);
        // Several fingerprints of one device do not compete with each other
        const rivals = matches.filter(
            m => m === best || !best.match.deviceId || m.match.deviceId !== best.match.deviceId,
        );
        const sum = rivals.reduce((total, m) => total + weight(m.distance), 0);
        best.match.confidence = (weight(best.distance) / sum) * (1 - 0.4 * best.distance);
        return best.match;
    }

    private addRun(channel: string, raw: RawRun, history: boolean): Run | null {
        const duration = raw.end - raw.start;
        if (duration < this.options.minRunMs || raw.power <= 0) {
            return null;
        }
        const run: Run = {
            id: createId(),
            channel,
            start: raw.start,
            end: raw.end,
            power: Math.round(raw.power * 10) / 10,
            inrush: Math.round(raw.inrush * 100) / 100,
            energy: Math.round(((raw.power * duration) / 3_600_000) * 100) / 100,
        };
        if (history) {
            run.history = true;
        }
        this.classify(run);
        this.model.runs.push(run);
        if (run.deviceId) {
            if (!history) {
                this.book(run);
            }
            this.refine(run);
        }
        this.dirty = true;
        return run;
    }

    private classify(run: Run): void {
        const match = this.match(run.channel, run.power, (run.end - run.start) / 1000);
        run.deviceId = match?.deviceId;
        run.ignoredId = match?.ignoredId;
        run.fingerprintId = match?.deviceId ? match.fingerprint.id : undefined;
        run.confidence = match ? Math.round(match.confidence * 100) / 100 : undefined;
    }

    /**
     * Lets the fingerprint follow slow changes of the device
     *
     * @param run The newest run of the device
     */
    private refine(run: Run): void {
        const device = this.model.devices.find(d => d.id === run.deviceId);
        const index = device?.fingerprints.findIndex(f => f.id === run.fingerprintId) ?? -1;
        if (!device || index < 0) {
            return;
        }
        const old = device.fingerprints[index];
        const recent = this.model.runs.filter(r => r.fingerprintId === old.id && (r.confidence ?? 0) >= 0.5).slice(-60);
        const next = recent.length >= 10 ? createFingerprint(old.id, recent) : old;
        device.fingerprints[index] = { ...next, runs: old.runs + 1 };
    }

    // ---------- energy ----------

    private book(run: Run, sign: 1 | -1 = 1): void {
        const device = this.model.devices.find(d => d.id === run.deviceId);
        if (!device || !!run.booked === (sign === 1)) {
            return;
        }
        run.booked = sign === 1;
        const day = dayOf(run.end);
        const total = (device.days[day] ||= { wh: 0, runs: 0 });
        total.wh = Math.max(0, total.wh + sign * run.energy);
        total.runs = Math.max(0, total.runs + sign);
        device.totalWh = Math.max(0, device.totalWh + sign * run.energy);
        device.totalRuns = Math.max(0, device.totalRuns + sign);
    }

    /**
     * Energy of a device in a period
     *
     * @param deviceId ID of the device
     * @param period The period
     * @param previous The period before the present one
     * @param now The present time in ms
     * @returns The energy in Wh
     */
    energyOf(deviceId: string, period: Period, previous = false, now = Date.now()): number {
        const date = new Date(now);
        const [year, month, day] = [date.getFullYear(), date.getMonth(), date.getDate()];
        const back = previous ? 1 : 0;
        const monday = day - ((date.getDay() + 6) % 7);
        const quarter = Math.floor(month / 3) * 3;
        const start = (offset: number): Date => {
            switch (period) {
                case 'day':
                    return new Date(year, month, day + offset);
                case 'week':
                    return new Date(year, month, monday + offset * 7);
                case 'month':
                    return new Date(year, month + offset, 1);
                case 'quarter':
                    return new Date(year, quarter + offset * 3, 1);
                default:
                    return new Date(year + offset, 0, 1);
            }
        };
        const from = dayOf(start(-back).getTime());
        const to = dayOf(start(1 - back).getTime());
        return Object.entries(this.device(deviceId).days)
            .filter(([key]) => key >= from && key < to)
            .reduce((sum, [, total]) => sum + total.wh, 0);
    }

    // ---------- learning ----------

    private group(): { candidate: Candidate; runs: Run[] }[] {
        if (this.dirty) {
            this.dirty = false;
            const unknown = this.model.runs.filter(run => !run.deviceId && !run.ignoredId && !run.manual);
            this.groups = findCandidates(
                unknown,
                this.options.minRuns,
                this.model.candidates,
                this.model.devices,
                createId,
            );
            this.model.candidates = this.groups.map(({ candidate }) => this.plain(candidate));
        }
        return this.groups;
    }

    private plain(f: Fingerprint): Fingerprint {
        return {
            id: f.id,
            channel: f.channel,
            power: f.power,
            spread: f.spread,
            duration: f.duration,
            durationMin: f.durationMin,
            durationMax: f.durationMax,
            inrush: f.inrush,
            energy: f.energy,
            runs: f.runs,
        };
    }

    /** Groups of similar runs that are not confirmed yet */
    get candidates(): Candidate[] {
        return this.group().map(entry => entry.candidate);
    }

    /**
     * Takes over runs of recorded data. Runs that are known already are skipped
     *
     * @param channel The circuit
     * @param runs The runs
     * @returns Number of new runs
     */
    importRuns(channel: string, runs: RawRun[]): number {
        const known = this.model.runs.filter(run => run.channel === channel);
        const oldest = Date.now() - this.options.retentionDays * DAY_MS;
        let added = 0;
        for (const raw of runs) {
            const duplicate = known.some(
                run =>
                    Math.abs(run.start - raw.start) < 60_000 &&
                    Math.abs(run.end - raw.end) < 60_000 &&
                    Math.abs(run.power - raw.power) < raw.power * 0.15,
            );
            if (!duplicate && raw.end >= oldest && this.addRun(channel, raw, true)) {
                added++;
            }
        }
        this.model.runs.sort((a, b) => a.end - b.end);
        this.prune();
        return added;
    }

    /**
     * Removes old data
     *
     * @param now The present time in ms
     */
    prune(now = Date.now()): void {
        const oldest = now - this.options.retentionDays * DAY_MS;
        const before = this.model.runs.length;
        this.model.runs = this.model.runs.filter(run => run.end >= oldest).slice(-MAX_RUNS);
        this.dirty ||= before !== this.model.runs.length;
        const oldestDay = dayOf(now - MAX_DAYS * DAY_MS);
        for (const device of this.model.devices) {
            for (const day of Object.keys(device.days)) {
                if (day < oldestDay) {
                    delete device.days[day];
                }
            }
        }
    }

    /**
     * Makes a device out of one or several candidates or adds them to an existing device
     *
     * @param candidateIds IDs of the candidates
     * @param target Name of the new device or ID of the existing one
     * @param target.name Name of the new device
     * @param target.deviceId ID of the existing device
     * @param target.icon Picture as data URL
     * @param includePast Count the runs so far too
     * @returns The device
     */
    confirm(candidateIds: string[], target: DeviceTarget, includePast: boolean): Device {
        const groups = candidateIds.map(id => {
            const group = this.group().find(entry => entry.candidate.id === id);
            if (!group) {
                throw new EngineError('NOT_FOUND', `There is no candidate "${id}"`);
            }
            return group.runs;
        });
        return this.teach(groups, target, includePast);
    }

    /**
     * Teaches a device with groups of runs
     *
     * @param groups Every group becomes a fingerprint
     * @param target Name of the new device or ID of the existing one
     * @param target.name Name of the new device
     * @param target.deviceId ID of the existing device
     * @param target.icon Picture as data URL
     * @param includePast Count the runs so far too
     * @returns The device
     */
    teach(groups: Run[][], target: DeviceTarget, includePast: boolean): Device {
        if (!groups.length || groups.some(group => !group.length)) {
            throw new EngineError('NO_RUNS', 'There are no runs to learn from');
        }
        const icon = this.checkIcon(target.icon);
        const device = target.deviceId ? this.device(target.deviceId) : this.createDevice(target.name);
        if (icon) {
            device.icon = icon;
        }
        for (const runs of groups) {
            const fingerprint = createFingerprint(createId(), runs);
            device.fingerprints.push(fingerprint);
            for (const run of runs) {
                this.assign(run, device.id, fingerprint.id, 1, includePast);
            }
        }
        // Single runs that did not belong to a candidate can match now
        for (const run of this.model.runs) {
            if (!run.deviceId && !run.ignoredId && !run.manual) {
                this.classify(run);
                if (run.deviceId && includePast) {
                    this.book(run);
                }
            }
        }
        this.dirty = true;
        return device;
    }

    private createDevice(name?: string): Device {
        const trimmed = this.checkName(name);
        const base =
            trimmed
                .toLowerCase()
                .replace(/ä/g, 'ae')
                .replace(/ö/g, 'oe')
                .replace(/ü/g, 'ue')
                .replace(/ß/g, 'ss')
                .normalize('NFD')
                .replace(/[^a-z0-9]+/g, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 40) || 'device';
        let id = base;
        for (let i = 2; this.model.devices.some(device => device.id === id); i++) {
            id = `${base}_${i}`;
        }
        const device: Device = {
            id,
            name: trimmed,
            fingerprints: [],
            totalWh: 0,
            totalRuns: 0,
            days: {},
            created: Date.now(),
        };
        this.model.devices.push(device);
        return device;
    }

    private checkName(name: unknown): string {
        const trimmed = typeof name === 'string' ? name.trim().slice(0, 80) : '';
        if (!trimmed) {
            throw new EngineError('NAME_MISSING', 'The device needs a name');
        }
        return trimmed;
    }

    private checkIcon(icon: unknown): string | undefined {
        if (icon === undefined || icon === null || icon === '') {
            return undefined;
        }
        if (typeof icon !== 'string' || !icon.startsWith('data:image/') || icon.length > MAX_ICON_LENGTH) {
            throw new EngineError(
                'INVALID_ICON',
                `The icon must be a data URL of an image with up to ${MAX_ICON_LENGTH} characters`,
            );
        }
        return icon;
    }

    private assign(
        run: Run,
        deviceId: string | undefined,
        fingerprintId: string | undefined,
        confidence: number | undefined,
        book: boolean,
    ): void {
        if (run.booked) {
            this.book(run, -1);
        }
        run.deviceId = deviceId;
        run.fingerprintId = fingerprintId;
        run.ignoredId = undefined;
        run.confidence = confidence;
        if (deviceId && book) {
            this.book(run);
        }
    }

    /**
     * Hides a candidate and all of its future runs
     *
     * @param candidateId ID of the candidate
     */
    ignore(candidateId: string): void {
        const group = this.group().find(entry => entry.candidate.id === candidateId);
        if (!group) {
            throw new EngineError('NOT_FOUND', `There is no candidate "${candidateId}"`);
        }
        this.model.ignored.push(this.plain(group.candidate));
        group.runs.forEach(run => (run.ignoredId = candidateId));
        this.dirty = true;
    }

    /**
     * Shows an ignored candidate again
     *
     * @param ignoredId ID of the ignored fingerprint
     */
    restore(ignoredId: string): void {
        if (!this.model.ignored.some(f => f.id === ignoredId)) {
            throw new EngineError('NOT_FOUND', `There is no ignored fingerprint "${ignoredId}"`);
        }
        this.model.ignored = this.model.ignored.filter(f => f.id !== ignoredId);
        this.model.runs.filter(run => run.ignoredId === ignoredId).forEach(run => (run.ignoredId = undefined));
        this.dirty = true;
    }

    /**
     * Runs that started and ended in a period and that do not belong to a device
     *
     * @param from Start in ms
     * @param to End in ms
     * @returns Groups of similar runs, the one with the most energy first
     */
    unknownGroups(from: number, to: number): Run[][] {
        const runs = this.model.runs.filter(run => !run.deviceId && run.start >= from && run.end <= to);
        const channels = [...new Set(runs.map(run => run.channel))];
        const energy = (list: Run[]): number => list.reduce((sum, run) => sum + run.energy, 0);
        return channels
            .flatMap(channel =>
                groupRuns(
                    runs.filter(run => run.channel === channel),
                    1,
                ),
            )
            .sort((a, b) => energy(b) - energy(a));
    }

    // ---------- devices ----------

    /**
     * Finds a device
     *
     * @param id ID of the device
     * @returns The device, an unknown ID is an error
     */
    device(id: string): Device {
        const device = this.model.devices.find(d => d.id === id);
        if (!device) {
            throw new EngineError('NOT_FOUND', `There is no device "${id}"`);
        }
        return device;
    }

    private fingerprint(deviceId: string, fingerprintId: string): Fingerprint | undefined {
        return this.model.devices.find(d => d.id === deviceId)?.fingerprints.find(f => f.id === fingerprintId);
    }

    /**
     * Renames a device. Its ID stays the same
     *
     * @param id ID of the device
     * @param name The new name
     * @param icon The new picture as data URL, without it the old one stays
     * @returns The device
     */
    rename(id: string, name: unknown, icon?: unknown): Device {
        const device = this.device(id);
        const newIcon = this.checkIcon(icon);
        device.name = this.checkName(name);
        device.icon = newIcon ?? device.icon;
        return device;
    }

    /**
     * Deletes a device. Its runs are unknown again
     *
     * @param id ID of the device
     */
    deleteDevice(id: string): void {
        this.device(id);
        this.model.devices = this.model.devices.filter(d => d.id !== id);
        for (const run of this.model.runs) {
            if (run.deviceId === id) {
                run.booked = undefined;
                run.manual = undefined;
                this.classify(run);
            }
        }
        for (const [key, active] of this.active) {
            if (active.deviceId === id) {
                this.active.delete(key);
            }
        }
        this.dirty = true;
    }

    /**
     * Moves everything of one device into another one
     *
     * @param sourceId ID of the device that disappears
     * @param targetId ID of the device that stays
     * @returns The device that stays
     */
    merge(sourceId: string, targetId: string): Device {
        const source = this.device(sourceId);
        const target = this.device(targetId);
        if (source === target) {
            throw new EngineError('SAME_DEVICE', 'A device cannot be merged with itself');
        }
        target.fingerprints.push(...source.fingerprints);
        target.totalWh += source.totalWh;
        target.totalRuns += source.totalRuns;
        for (const [day, total] of Object.entries(source.days)) {
            const sum = (target.days[day] ||= { wh: 0, runs: 0 });
            sum.wh += total.wh;
            sum.runs += total.runs;
        }
        this.model.runs.filter(run => run.deviceId === sourceId).forEach(run => (run.deviceId = targetId));
        for (const active of this.active.values()) {
            if (active.deviceId === sourceId) {
                active.deviceId = targetId;
            }
        }
        this.model.devices = this.model.devices.filter(d => d !== source);
        this.dirty = true;
        return target;
    }

    /**
     * Makes a new device out of one run. Similar unknown runs are assigned to it too
     *
     * @param runId ID of the run
     * @param target Name and picture of the new device
     * @param target.name Name of the new device
     * @param target.icon Picture as data URL
     * @param includePast Count the similar runs so far too
     * @returns The device
     */
    nameRun(runId: string, target: Pick<DeviceTarget, 'name' | 'icon'>, includePast: boolean): Device {
        const run = this.model.runs.find(r => r.id === runId);
        if (!run) {
            throw new EngineError('NOT_FOUND', `There is no run "${runId}"`);
        }
        const counted = run.booked || !run.history;
        const device = this.teach([[run]], { name: target.name, icon: target.icon }, includePast);
        if (counted) {
            this.book(run);
        }
        run.manual = true;
        return device;
    }

    /**
     * Corrects the assignment of a run
     *
     * @param runId ID of the run
     * @param deviceId ID of the right device, null if it belongs to none
     * @returns IDs of the devices whose energy has changed
     */
    correct(runId: string, deviceId: string | null): string[] {
        const run = this.model.runs.find(r => r.id === runId);
        if (!run) {
            throw new EngineError('NOT_FOUND', `There is no run "${runId}"`);
        }
        const changed = run.deviceId ? [run.deviceId] : [];
        const counted = run.booked || !run.history;
        if (deviceId === null) {
            this.assign(run, undefined, undefined, undefined, false);
        } else {
            const duration = (run.end - run.start) / 1000;
            const nearest = this.device(deviceId)
                .fingerprints.filter(f => f.channel === run.channel)
                .map(f => ({ f, distance: distance(f, run.power, duration) }))
                .sort((a, b) => a.distance - b.distance)[0];
            // A run far away from the device must not distort its fingerprint
            const fingerprintId = nearest && nearest.distance <= 2 ? nearest.f.id : undefined;
            this.assign(run, deviceId, fingerprintId, 1, counted);
            this.refine(run);
            changed.push(deviceId);
        }
        run.manual = true;
        this.dirty = true;
        return changed;
    }
}
