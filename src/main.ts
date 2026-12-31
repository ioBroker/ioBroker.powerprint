import { I18n, Adapter, getAbsoluteInstanceDataDir, type AdapterOptions } from '@iobroker/adapter-core';
import { join } from 'node:path';
import { Circuit, GAP_MS, type CircuitSource } from './lib/circuit';
import { DEVICE_STATES, deviceValues } from './lib/deviceStates';
import { emptyModel, Engine, EngineError, type Period } from './lib/engine';
import { COMMANDS, HELP } from './lib/help';
import { learnFromHistory } from './lib/historyLearner';
import {
    enableRecording,
    getRecording,
    type Meter,
    type Recording,
    type RecordingAccess,
    type StateSettings,
} from './lib/recording';
import { buildCircuits, isMeasured } from './lib/sources';
import { Storage } from './lib/storage';
import type { Device, DeviceTarget, OpenRise, Run } from './lib/types';

const DAY_MS = 86_400_000;
/** Time between two updates of the summary and two points of the chart */
const SUMMARY_MS = 10_000;
/** Points of the chart, 2 hours */
const TRACE_POINTS = 720;
/** Teaching ends by itself after this time */
const MAX_TEACHING_MS = 3_600_000;
const SAVE_DELAY_MS = 60_000;
/** Longest time to wait for the answer of a history instance */
const HISTORY_TIMEOUT_MS = 5000;
const PERIODS: Period[] = ['day', 'week', 'month', 'quarter', 'year'];

/** Recording of one consumer that the user switches on and off */
interface Teaching extends DeviceTarget {
    state: 'recording' | 'evaluating' | 'done' | 'none' | 'ambiguous';
    start: number;
    groups?: { power: number; duration: number; runIds: string[] }[];
}

/** Progress of learning from recorded data */
interface HistoryStatus {
    running: boolean;
    progress: number;
    added?: number;
    /** Names of the meters without recorded values in the period */
    empty?: string[];
    error?: string;
}

/** A problem for the system health of admin */
interface HealthFinding {
    check: string;
    severity: 'error' | 'warning' | 'info';
    lens: 'running' | 'config';
    title: ioBroker.StringOrTranslated;
    message: ioBroker.StringOrTranslated;
}

type Message = Record<string, unknown>;

class Powerprint extends Adapter {
    private engine = new Engine(emptyModel(), { minRunMs: 8000, minRuns: 4, retentionDays: 60 });
    private storage: Storage | undefined;
    private circuitSources = new Map<string, CircuitSource[]>();
    private circuits: Circuit[] = [];
    /** Steady power without metered consumers per hour, for the base load */
    private lowest: { hour: number; power: number }[] = [];
    private trace: { ts: number; total: number; recognized: number }[] = [];
    private lastSummary = 0;
    private today = new Date().getDate();
    private teaching: Teaching | null = null;
    private history: HistoryStatus = { running: false, progress: 0 };
    private saveTimer: ioBroker.Timeout | undefined;
    private teachingTimer: ioBroker.Timeout | undefined;
    private missing: string[] = [];
    /** Objects of unknown devices that stay because of their settings, so the warning comes only once */
    private readonly keptObjects = new Set<string>();
    private stopping = false;

    public constructor(options: Partial<AdapterOptions> = {}) {
        super({ ...options, name: 'powerprint' });
        this.on('ready', () => this.onReady());
        this.on('stateChange', (id, state) => this.onStateChange(id, state));
        this.on('message', obj => this.onMessage(obj));
        this.on('unload', callback => this.onUnload(callback));
    }

    private async onReady(): Promise<void> {
        await I18n.init(join(__dirname, '..', 'admin'), this);
        await this.setState('info.connection', false, true);
        await this.loadModel();

        await this.createCircuits();
        await this.syncDeviceObjects();
        await this.updateDevices(this.engine.model.devices.map(device => device.id));
        await this.setState('teaching.active', false, true);
        await this.updateCandidates();
        this.subscribeStates('teaching.*');

        if (!this.circuits.length) {
            this.log.warn('No main meter is configured. Please select the power of the house in the settings');
            return;
        }
        this.setInterval(() => this.tick(), this.limit(this.config.sampleInterval, 1, 10, 2) * 1000);
        this.setInterval(() => this.learn(), 5 * 60_000);
    }

    /**
     * A number of the settings inside of its limits
     *
     * @param value The value of the settings
     * @param min Lower limit
     * @param max Upper limit
     * @param def Used if the value is no number
     */
    private limit(value: unknown, min: number, max: number, def: number): number {
        const number = value === '' || value === null ? NaN : Number(value);
        return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : def;
    }

    private async loadModel(): Promise<void> {
        const options = {
            minRunMs: this.limit(this.config.minRunTime, 2, 600, 8) * 1000,
            minRuns: this.limit(this.config.minRuns, 2, 50, 4),
            retentionDays: this.limit(this.config.retentionDays, 7, 365, 60),
        };
        const storage = new Storage(getAbsoluteInstanceDataDir(this));
        try {
            this.engine = new Engine(await storage.load(), options);
        } catch (e) {
            this.engine = new Engine(emptyModel(), options);
            const file = await storage.quarantine();
            this.log.error(`Cannot read the learned data (${(e as Error).message}). It was moved to ${file}`);
        }
        this.engine.prune();
        // Not earlier: a stop while loading must not overwrite the file with an empty model
        this.storage = storage;
    }

    // ---------- power of the house ----------

    private newCircuits(penalty: boolean): Circuit[] {
        const options = {
            minStep: this.limit(this.config.minStep, 20, 2000, 50),
            settleMs: this.limit(this.config.settleTime, 1, 60, 4) * 1000,
            tolerance: this.limit(this.config.tolerance, 5, 30, 15) / 100,
            maxRunMs: this.limit(this.config.maxRunTime, 1, 168, 24) * 3_600_000,
        };
        return [...this.circuitSources].map(
            ([channel, sources]) =>
                new Circuit(
                    channel,
                    sources,
                    options,
                    penalty
                        ? (rise: OpenRise, now: number): number => this.engine.endPenalty(channel, rise, now)
                        : undefined,
                ),
        );
    }

    private async createCircuits(): Promise<void> {
        const sources = this.config.sources || [];
        const metered = this.config.metered || [];
        const units = new Map<string, string | undefined>();
        for (const { oid } of [...sources, ...metered].filter(row => row.enabled && row.oid)) {
            if (oid.startsWith(`${this.namespace}.`)) {
                this.log.warn(`${oid} is an estimate of this instance and cannot be used as a meter`);
                continue;
            }
            const obj = await this.getForeignObjectAsync(oid);
            if (obj) {
                units.set(oid, (obj.common as ioBroker.StateCommon).unit);
            } else {
                this.missing.push(oid);
                this.log.warn(`The state ${oid} of the settings does not exist`);
            }
        }
        this.circuitSources = buildCircuits(
            sources.filter(row => units.has(row.oid)),
            metered.filter(row => units.has(row.oid)),
            units,
        );
        this.circuits = this.newCircuits(true);

        const used = new Set([...this.circuitSources.values()].flat().map(source => source.id));
        for (const id of used) {
            await this.subscribeForeignStatesAsync(id);
            const state = await this.getForeignStateAsync(id);
            if (state) {
                this.takeOver(id, state);
            }
        }
    }

    private takeOver(id: string, state: ioBroker.State): void {
        if (state.val === null || state.val === '' || !isMeasured(id, state)) {
            return;
        }
        this.circuits.forEach(circuit => circuit.setValue(id, Number(state.val), state.ts));
    }

    private tick(): void {
        const now = Date.now();
        const changed = new Set<string>(this.engine.expire(now));
        let total = 0;
        let metered = 0;
        let steady = 0;
        let complete = true;

        for (const circuit of this.circuits) {
            const evaluated = circuit.evaluate(now);
            if (!evaluated) {
                complete = false;
                continue;
            }
            total += evaluated.sample.residual + evaluated.sample.metered;
            metered += evaluated.sample.metered;
            steady += circuit.detector.steadyLevel ?? evaluated.sample.residual;
            if (evaluated.result) {
                const change = this.engine.apply(circuit.channel, evaluated.result);
                change.devices.forEach(id => changed.add(id));
                if (change.runs.length) {
                    this.scheduleSave();
                    for (const run of change.runs) {
                        this.log.debug(
                            `Run: ${run.power} W, ${Math.round((run.end - run.start) / 1000)} s, ${run.deviceId || 'unknown'}`,
                        );
                    }
                }
            }
        }

        const today = new Date(now).getDate();
        if (today !== this.today) {
            this.today = today;
            this.engine.prune(now);
            this.engine.model.devices.forEach(device => changed.add(device.id));
        }
        if (changed.size) {
            this.run(this.updateDevices([...changed]));
        }
        if (now - this.lastSummary >= SUMMARY_MS || changed.size) {
            this.lastSummary = now;
            this.run(this.updateSummary(now, complete, total, metered, steady));
        }
    }

    private async updateSummary(
        now: number,
        complete: boolean,
        total: number,
        metered: number,
        steady: number,
    ): Promise<void> {
        const alive = complete && this.circuits.every(circuit => now - circuit.lastUpdate <= GAP_MS);
        await this.setStateChangedAsync('info.connection', alive, true);
        await this.setStateChangedAsync('info.updateInterval', Math.round(this.updateInterval / 100) / 10, true);
        if (!alive) {
            return;
        }
        const hour = Math.floor(now / 3_600_000);
        const last = this.lowest[this.lowest.length - 1];
        if (last?.hour === hour) {
            last.power = Math.min(last.power, steady);
        } else {
            this.lowest = [...this.lowest.filter(entry => entry.hour > hour - 24), { hour, power: steady }];
        }
        const recognized = this.engine.activeDevices.reduce((sum, active) => sum + active.power, 0);
        const baseload = Math.max(0, Math.min(...this.lowest.map(entry => entry.power)));
        const values = {
            power: total,
            metered,
            recognized,
            baseload,
            unexplained: Math.max(0, total - metered - recognized - baseload),
        };
        this.trace.push({ ts: now, total: Math.round(total), recognized: Math.round(recognized) });
        this.trace = this.trace.slice(-TRACE_POINTS);
        for (const [id, value] of Object.entries(values)) {
            await this.setStateChangedAsync(`summary.${id}`, Math.round(value), true);
        }
    }

    /** Typical time between two values of the slowest main meter in ms */
    private get updateInterval(): number {
        return Math.max(0, ...this.circuits.map(circuit => circuit.updateInterval));
    }

    // ---------- objects and states ----------

    private async createDeviceObjects(device: Device): Promise<void> {
        await this.extendObjectAsync(`devices.${device.id}`, {
            type: 'device',
            common: { name: device.name, ...(device.icon ? { icon: device.icon } : undefined) },
            native: {},
        });
        for (const [id, { name, ...common }] of Object.entries(DEVICE_STATES)) {
            await this.setObjectNotExistsAsync(`devices.${device.id}.${id}`, {
                type: 'state',
                common: { ...common, name: I18n.getTranslatedObject(name), read: true, write: false },
                native: {},
            });
        }
    }

    /**
     * Creates the objects of all devices and removes those of unknown devices. If the learned data got lost, the
     * devices are unknown too, so objects with settings of the user (e.g. for the recording) stay
     *
     * @param deleted ID of the device that the user has just deleted, its objects are always removed
     */
    private async syncDeviceObjects(deleted?: string): Promise<void> {
        for (const device of this.engine.model.devices) {
            await this.createDeviceObjects(device);
        }
        const known = new Set(this.engine.model.devices.map(device => `${this.namespace}.devices.${device.id}`));
        const existing = await this.getForeignObjectsAsync(`${this.namespace}.devices.*`, 'device');
        const unknown = Object.keys(existing).filter(id => !known.has(id) && !this.keptObjects.has(id));
        for (const id of unknown) {
            const relative = id.slice(this.namespace.length + 1);
            if (relative !== `devices.${deleted}` && (await this.hasCustomSettings(id))) {
                this.keptObjects.add(id);
                this.log.warn(`${id} belongs to no known device. It is kept because its states have custom settings`);
            } else {
                await this.delObjectAsync(relative, { recursive: true });
            }
        }
    }

    private async hasCustomSettings(deviceId: string): Promise<boolean> {
        const states = await this.getForeignObjectsAsync(`${deviceId}.*`, 'state');
        return Object.values(states).some(({ common }) => common.custom && Object.keys(common.custom).length > 0);
    }

    private async updateDevices(ids: string[]): Promise<void> {
        const now = Date.now();
        for (const id of ids) {
            const device = this.engine.model.devices.find(d => d.id === id);
            if (device) {
                const active = this.engine.activeDevices.filter(a => a.deviceId === id);
                const values = deviceValues(device, active, this.lastRun(id), now);
                for (const [state, value] of Object.entries(values)) {
                    await this.setStateChangedAsync(`devices.${id}.${state}`, value, true);
                }
            }
        }
    }

    private lastRun(deviceId: string): Run | undefined {
        const runs = this.engine.model.runs;
        for (let i = runs.length - 1; i >= 0; i--) {
            if (runs[i].deviceId === deviceId) {
                return runs[i];
            }
        }
        return undefined;
    }

    private learn(): void {
        this.run(this.updateCandidates());
    }

    private async updateCandidates(): Promise<void> {
        await this.setStateChangedAsync('learning.candidates', this.engine.candidates.length, true);
    }

    /**
     * Waits for work in the background and logs its errors
     *
     * @param work The work
     */
    private run(work: Promise<unknown>): void {
        work.catch((e: Error) => !this.stopping && this.log.error(e.message));
    }

    private scheduleSave(): void {
        this.saveTimer ||= this.setTimeout(() => {
            this.saveTimer = undefined;
            this.run(this.save());
        }, SAVE_DELAY_MS);
    }

    private async save(): Promise<void> {
        await this.storage?.save(this.engine.model);
    }

    /**
     * Writes everything after a change by the user
     *
     * @param deleted ID of the device that the user has deleted
     */
    private async commit(deleted?: string): Promise<void> {
        // A device that is already on while it gets its name is recognized at once
        this.circuits.forEach(circuit => this.engine.switchOn(circuit.channel, circuit.pairer.open));
        this.engine.expire(Date.now());
        await this.save();
        await this.syncDeviceObjects(deleted);
        await this.updateDevices(this.engine.model.devices.map(device => device.id));
        await this.updateCandidates();
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        if (!state) {
            return;
        }
        if (!id.startsWith(`${this.namespace}.`)) {
            this.takeOver(id, state);
        } else if (!state.ack) {
            this.run(this.onCommand(id.slice(this.namespace.length + 1), state.val));
        }
    }

    private async onCommand(id: string, value: ioBroker.StateValue): Promise<void> {
        if (id === 'teaching.name') {
            await this.setState(id, value, true);
        } else if (id === 'teaching.active') {
            try {
                if (value) {
                    const name = (await this.getStateAsync('teaching.name'))?.val;
                    await this.startTeaching({ name });
                } else {
                    await this.stopTeaching();
                }
            } catch (e) {
                this.log.warn((e as Error).message);
                await this.setState('teaching.active', this.teaching?.state === 'recording', true);
            }
        }
    }

    // ---------- teaching ----------

    private target(message: Message): DeviceTarget {
        if (typeof message.deviceId === 'string' && message.deviceId) {
            return { deviceId: this.engine.device(message.deviceId).id };
        }
        const name = typeof message.name === 'string' ? message.name.trim() : '';
        if (!name) {
            throw new EngineError('NAME_MISSING', 'The device needs a name');
        }
        return { name, icon: typeof message.icon === 'string' ? message.icon : undefined };
    }

    private async startTeaching(message: Message): Promise<void> {
        const target = this.target(message);
        if (!this.circuits.length) {
            throw new EngineError('NOT_CONFIGURED', 'No main meter is configured');
        }
        this.clearTimeout(this.teachingTimer);
        this.teaching = { state: 'recording', start: Date.now(), ...target };
        this.teachingTimer = this.setTimeout(() => this.run(this.stopTeaching()), MAX_TEACHING_MS);
        await this.setState('teaching.active', true, true);
        await this.setState('teaching.result', 'recording', true);
    }

    private async stopTeaching(): Promise<void> {
        const teaching = this.teaching;
        if (teaching?.state !== 'recording') {
            throw new EngineError('NOT_ACTIVE', 'Teaching is not active');
        }
        teaching.state = 'evaluating';
        this.clearTimeout(this.teachingTimer);
        // The end of the run is known only after the power was steady for some time
        const evaluateAfter = Math.max(0, ...this.circuits.map(circuit => circuit.detector.settleMs)) * 1.5 + 5000;
        this.teachingTimer = this.setTimeout(() => this.run(this.evaluateTeaching(teaching)), evaluateAfter);
        await this.setState('teaching.active', false, true);
        await this.setState('teaching.result', 'evaluating', true);
    }

    private async evaluateTeaching(teaching: Teaching): Promise<void> {
        if (this.teaching !== teaching) {
            return;
        }
        const groups = this.engine.unknownGroups(teaching.start - 5000, Date.now());
        if (groups.length === 1) {
            this.engine.teach(groups, this.target({ ...teaching }), true);
            teaching.state = 'done';
            await this.commit();
        } else if (groups.length) {
            teaching.state = 'ambiguous';
            teaching.groups = groups.slice(0, 10).map(runs => ({
                power: Math.round(runs[0].power),
                duration: Math.round((runs[0].end - runs[0].start) / 1000),
                runIds: runs.map(run => run.id),
            }));
        } else {
            teaching.state = 'none';
        }
        await this.setState('teaching.result', teaching.state, true);
    }

    private async cancelTeaching(): Promise<void> {
        this.clearTimeout(this.teachingTimer);
        this.teaching = null;
        await this.setState('teaching.active', false, true);
        await this.setState('teaching.result', '', true);
    }

    // ---------- learning from recorded data ----------

    /** All meters of the settings that exist */
    private get meters(): Meter[] {
        const rows = [...(this.config.sources || []), ...(this.config.metered || [])];
        const meters = new Map<string, Meter>();
        for (const { id, metered } of [...this.circuitSources.values()].flat()) {
            const name = rows.find(row => row.enabled && row.oid === id)?.name || id;
            meters.set(id, { id, name, metered });
        }
        return [...meters.values()];
    }

    private readonly recordingAccess: RecordingAccess = {
        send: (instance, command, message) =>
            this.sendToAsync(instance, command, message, { timeout: HISTORY_TIMEOUT_MS }),
        custom: async (id, instance) =>
            (await this.getForeignObjectAsync(id))?.common.custom?.[instance] as StateSettings | undefined,
    };

    private async getRecording(): Promise<Recording> {
        const config = await this.getForeignObjectAsync('system.config');
        const { rows } = await this.getObjectViewAsync('system', 'instance', {
            startkey: 'system.adapter.',
            endkey: 'system.adapter.\u9999',
        });
        const instances = [];
        for (const { value } of rows) {
            if (value?.common.getHistory) {
                const alive = await this.getForeignStateAsync(`${value._id}.alive`);
                instances.push({ id: value._id.replace('system.adapter.', ''), alive: !!alive?.val });
            }
        }
        const selected = this.config.historyInstance || config?.common.defaultHistory || '';
        return getRecording(selected, instances, this.meters, this.recordingAccess);
    }

    /** The state of the recording, throws if the history instance cannot be used */
    private async usableRecording(): Promise<Recording> {
        const recording = await this.getRecording();
        const { instance } = recording;
        if (!instance) {
            throw new EngineError('NO_HISTORY', 'No history instance is selected in the settings');
        }
        if (!recording.alive) {
            throw new EngineError('NOT_CONNECTED', `The instance ${instance} is not running`);
        }
        return recording;
    }

    /**
     * Switches on the recording of meters. Only on the request of the user, as it changes the settings of foreign states
     *
     * @param ids IDs of the meters, other states are ignored
     */
    private async enableRecording(ids: string[]): Promise<Recording> {
        const recording = await this.usableRecording();
        const missing = recording.meters.filter(meter => meter.recorded !== 'on' && ids.includes(meter.id));
        try {
            await enableRecording(
                recording.instance,
                missing.map(({ id }) => id),
                this.recordingAccess,
            );
        } catch (e) {
            this.log.error(`${recording.instance} cannot record the meters: ${(e as Error).message}`);
            throw new EngineError('RECORDING_FAILED', 'Cannot switch on the recording');
        }
        if (missing.length) {
            this.log.info(`${recording.instance} now records ${missing.map(({ id }) => id).join(', ')}`);
        }
        // The history instance needs a moment until it reports the new states itself
        missing.forEach(meter => (meter.recorded = 'on'));
        return recording;
    }

    private async startHistory(days: number): Promise<void> {
        if (this.history.running) {
            throw new EngineError('BUSY', 'Learning from recorded data is already running');
        }
        if (!this.circuits.length) {
            throw new EngineError('NOT_CONFIGURED', 'No main meter is configured');
        }
        const recording = await this.usableRecording();
        const { instance } = recording;
        const missing = recording.meters.find(meter => !meter.metered && meter.recorded !== 'on');
        if (missing) {
            throw new EngineError('NOT_RECORDED', `${instance} does not record every change of ${missing.id}`);
        }
        // The checks above take some time
        if (this.history.running) {
            throw new EngineError('BUSY', 'Learning from recorded data is already running');
        }
        this.history = { running: true, progress: 0 };
        this.run(this.learnHistory(instance, days));
    }

    private async learnHistory(instance: string, days: number): Promise<void> {
        const status = this.history;
        const to = Date.now();
        try {
            const { runs, values, empty } = await learnFromHistory({
                circuits: this.newCircuits(false),
                from: to - days * DAY_MS,
                to,
                stepMs: this.limit(this.config.sampleInterval, 1, 10, 2) * 1000,
                read: async (id, start, end, limit) => {
                    const answer = await this.getHistoryAsync(id, {
                        instance,
                        start,
                        end,
                        count: limit,
                        limit,
                        aggregate: 'none',
                        ignoreNull: true,
                        removeBorderValues: true,
                        returnNewestEntries: false,
                    });
                    return (answer.result || []).map(({ ts, val }) => ({ ts, val }));
                },
                progress: share => {
                    status.progress = share;
                    return status.running && !this.stopping;
                },
            });
            if (this.stopping) {
                return;
            }
            status.added = 0;
            for (const [channel, list] of runs) {
                status.added += this.engine.importRuns(channel, list);
            }
            status.empty = this.meters.filter(({ id }) => empty.includes(id)).map(({ name }) => name);
            if (status.empty.length) {
                this.log.warn(`${instance} has no values of this period for ${status.empty.join(', ')}`);
            }
            this.log.info(`Learned from ${values} recorded values of ${instance}: ${status.added} new runs`);
            await this.commit();
        } catch (e) {
            status.error = (e as Error).message;
            this.log.error(`Cannot learn from the recorded data of ${instance}: ${status.error}`);
        } finally {
            status.running = false;
        }
    }

    // ---------- messages ----------

    private onMessage(obj: ioBroker.Message): void {
        if (typeof obj !== 'object' || !obj.command) {
            return;
        }
        const message = (obj.message && typeof obj.message === 'object' ? obj.message : {}) as Message;
        this.run(
            this.answer(obj.command, message)
                .catch((e: Error) => {
                    if (!(e instanceof EngineError)) {
                        this.log.error(`${obj.command}: ${e.message}`);
                    }
                    return { error: e.message, reason: e instanceof EngineError ? e.reason : 'FAILED' };
                })
                .then(answer => {
                    if (obj.callback) {
                        this.sendTo(obj.from, obj.command, answer, obj.callback);
                    }
                }),
        );
    }

    private async answer(command: string, message: Message): Promise<object> {
        const text = (key: string): string => (typeof message[key] === 'string' ? message[key] : '');
        switch (command) {
            case 'help':
                return { help: HELP, commands: COMMANDS };
            case 'getHealth':
                return this.getHealth();
            case 'getStateUsages':
                return this.getStateUsages(message);
            case 'getOverview':
                return this.getOverview();
            case 'getRuns':
                return this.getRuns(text('deviceId'), this.limit(message.limit, 1, 1000, 100));
            case 'getEnergy':
                return this.getEnergy(text('source'), text('period'), message.previous === true);
            case 'confirmCandidates': {
                const ids = Array.isArray(message.ids) ? message.ids.map(String) : [];
                const device = this.engine.confirm(ids, this.target(message), message.includePast === true);
                await this.commit();
                return { deviceId: device.id };
            }
            case 'ignoreCandidate':
                this.engine.ignore(text('id'));
                break;
            case 'restoreIgnored':
                this.engine.restore(text('id'));
                break;
            case 'renameDevice':
                this.engine.rename(text('id'), message.name, message.icon);
                break;
            case 'deleteDevice':
                this.engine.deleteDevice(text('id'));
                await this.commit(text('id'));
                return { result: 'ok' };
            case 'mergeDevices':
                this.engine.merge(text('sourceId'), text('targetId'));
                await this.commit(text('sourceId'));
                return { result: 'ok' };
            case 'correctRun':
                if (message.deviceId === undefined && message.name !== undefined) {
                    const { name, icon } = this.target(message);
                    const device = this.engine.nameRun(text('id'), { name, icon }, message.includePast === true);
                    await this.commit();
                    return { deviceId: device.id };
                }
                this.engine.correct(text('id'), message.deviceId === null ? null : text('deviceId'));
                break;
            case 'teachRuns': {
                const ids = new Set(Array.isArray(message.runIds) ? message.runIds.map(String) : []);
                const runs = this.engine.model.runs.filter(run => ids.has(run.id) && !run.deviceId);
                const device = this.engine.teach([runs], this.target(message), true);
                await this.cancelTeaching();
                await this.commit();
                return { deviceId: device.id };
            }
            case 'startTeaching':
                await this.startTeaching(message);
                return { result: 'ok' };
            case 'stopTeaching':
                await this.stopTeaching();
                return { result: 'ok' };
            case 'cancelTeaching':
                await this.cancelTeaching();
                return { result: 'ok' };
            case 'getRecording':
                return this.getRecording();
            case 'enableRecording':
                return this.enableRecording(Array.isArray(message.ids) ? message.ids.map(String) : []);
            case 'learnHistory':
                await this.startHistory(this.limit(message.days, 1, 60, 14));
                return { result: 'ok' };
            case 'cancelHistory':
                this.history.running = false;
                return { result: 'ok' };
            default:
                return { error: `Unknown command: ${command}`, reason: 'UNKNOWN_COMMAND' };
        }
        await this.commit();
        return { result: 'ok' };
    }

    private getOverview(): object {
        const now = Date.now();
        return {
            status: {
                configured: this.circuits.length > 0,
                alive: this.circuits.length > 0 && this.circuits.every(c => now - c.lastUpdate <= GAP_MS),
                updateInterval: this.updateInterval,
                unknownRuns: this.engine.model.runs.filter(run => !run.deviceId && !run.ignoredId).length,
                runs: this.engine.model.runs.length,
                minRuns: this.limit(this.config.minRuns, 2, 50, 4),
            },
            devices: this.engine.model.devices.map(device => ({
                id: device.id,
                name: device.name,
                icon: device.icon,
                fingerprints: device.fingerprints,
                totalWh: device.totalWh,
                totalRuns: device.totalRuns,
                days: device.days,
                ...deviceValues(
                    device,
                    this.engine.activeDevices.filter(a => a.deviceId === device.id),
                    this.lastRun(device.id),
                    now,
                ),
            })),
            candidates: this.engine.candidates,
            ignored: this.engine.model.ignored,
            teaching: this.teaching,
            history: this.history,
            trace: this.trace,
        };
    }

    private getRuns(deviceId: string, limit: number): object {
        const runs = this.engine.model.runs.filter(run => !deviceId || run.deviceId === deviceId);
        return { runs: runs.slice(-limit).reverse() };
    }

    private getEnergy(source: string, period: string, previous: boolean): object {
        if (!PERIODS.includes(period as Period)) {
            throw new EngineError('INVALID_PERIOD', `period must be one of ${PERIODS.join(', ')}`);
        }
        const energy = this.engine.energyOf(source, period as Period, previous);
        return { quantity: Math.round(energy) / 1000, unit: 'kWh' };
    }

    private getHealth(): HealthFinding[] {
        const findings: HealthFinding[] = [];
        const add = (
            check: string,
            severity: HealthFinding['severity'],
            lens: HealthFinding['lens'],
            arg = '',
        ): void => {
            findings.push({
                check,
                severity,
                lens,
                title: I18n.getTranslatedObject(`health_${check}`),
                message: I18n.getTranslatedObject(`health_${check}_text`, arg),
            });
        };
        if (this.missing.length) {
            add('missingState', 'error', 'config', this.missing.join(', '));
        }
        if (!this.circuits.length) {
            add('noMeter', 'warning', 'config');
        } else if (this.updateInterval > 45_000) {
            add('slowMeter', 'warning', 'config', `${Math.round(this.updateInterval / 1000)}`);
        }
        return findings;
    }

    private getStateUsages(message: Message): object {
        const ids = Array.isArray(message.ids) ? message.ids.map(String) : null;
        const lang = typeof message.lang === 'string' ? (message.lang as ioBroker.Languages) : 'en';
        const rows = [
            ...(this.config.sources || []).map(row => ({ ...row, place: 'usage_source' })),
            ...(this.config.metered || []).map(row => ({ ...row, place: 'usage_metered' })),
        ];
        return {
            version: 1,
            usages: rows
                .filter(row => row.oid && (!ids || ids.includes(row.oid)))
                .map(row => ({
                    id: row.oid,
                    access: ['read'],
                    where: [I18n.getTranslatedObject(row.place)[lang] || row.place, row.name].filter(Boolean),
                    objectId: `system.adapter.${this.namespace}`,
                    active: row.enabled,
                })),
        };
    }

    private onUnload(callback: () => void): void {
        this.stopping = true;
        try {
            this.clearTimeout(this.saveTimer);
            this.clearTimeout(this.teachingTimer);
            this.save()
                .catch((e: Error) => this.log.error(`Cannot store the learned data: ${e.message}`))
                .then(() => this.setState('info.connection', false, true))
                .catch(() => undefined)
                .finally(callback);
        } catch {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<AdapterOptions> | undefined) => new Powerprint(options);
} else {
    // otherwise start the instance directly
    (() => new Powerprint())();
}
