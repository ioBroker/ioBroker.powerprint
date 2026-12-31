/** A state whose recorded values are needed to learn from the past */
export interface Meter {
    /** ID of the state */
    id: string;
    /** Name for the user */
    name: string;
    /** A consumer with its own meter. If false, the state is a part of the power of the house */
    metered: boolean;
}

/** on: every change is stored, coarse: thinned out, so single consumers cannot be found, off: not recorded */
export type RecordingState = 'on' | 'coarse' | 'off';

/** Which meters are recorded by a history instance */
export interface Recording {
    /** The history instance, empty if none is selected */
    instance: string;
    /** The instance is running */
    alive: boolean;
    /** Another running instance that records the whole power of the house, if the selected one does not */
    alternative?: string;
    /** All meters */
    meters: (Meter & { recorded: RecordingState })[];
}

/** A running or stopped instance that answers getHistory */
export interface HistoryInstance {
    /** For example history.0 */
    id: string;
    /** The instance is running */
    alive: boolean;
}

/** Settings of a state for a history instance */
export interface StateSettings {
    /** The state is recorded */
    enabled?: boolean;
    /** Only recorder: all = every change */
    filter?: string;
}

/** Access to ioBroker, so this file can be tested alone */
export interface RecordingAccess {
    /** Sends a message to an instance, rejects if there is no answer */
    send: (instance: string, command: string, message: object) => Promise<unknown>;
    /** Settings of a state for a history instance (common.custom), undefined if there are none */
    custom: (id: string, instance: string) => Promise<StateSettings | undefined>;
}

/** The recognition needs every value, also if the defaults of the history instance are coarser */
const RECORD_OPTIONS = {
    changesOnly: true,
    // Without a value for 30 minutes the recognition starts again
    changesRelogInterval: 600,
    changesMinDelta: 0,
    debounceTime: 0,
    blockTime: 0,
};

/**
 * The adapter recorder thins out the power to one value per minute or five minutes, if nothing else is set
 *
 * @param instance ID of the history instance
 */
const isRecorder = (instance: string): boolean => instance.startsWith('recorder.');

/**
 * Asks a history instance how it records the states
 *
 * @param instance The running or stopped history instance
 * @param ids IDs of the states
 * @param access Access to ioBroker
 * @returns The state of the recording for every ID
 */
async function recordedBy(
    instance: HistoryInstance,
    ids: string[],
    access: RecordingAccess,
): Promise<Map<string, RecordingState>> {
    const recorder = isRecorder(instance.id);
    if (instance.alive) {
        try {
            const answer = await access.send(instance.id, 'getEnabledDPs', {});
            if (answer && typeof answer === 'object' && !(answer instanceof Error) && !('error' in answer)) {
                // recorder adds how it stores the values: discrete = every change
                const enabled = answer as Record<string, { cls?: string } | undefined>;
                return new Map(
                    ids.map(id => [
                        id,
                        !enabled[id] ? 'off' : recorder && enabled[id].cls !== 'discrete' ? 'coarse' : 'on',
                    ]),
                );
            }
        } catch {
            // No answer: the settings of the states tell it too
        }
    }
    const recorded = new Map<string, RecordingState>();
    for (const id of ids) {
        const settings = await access.custom(id, instance.id);
        recorded.set(id, !settings?.enabled ? 'off' : recorder && settings.filter !== 'all' ? 'coarse' : 'on');
    }
    return recorded;
}

/**
 * Finds out which meters are recorded
 *
 * @param selected ID of the selected history instance, can be empty
 * @param instances All history instances
 * @param meters The meters of the settings
 * @param access Access to ioBroker
 * @returns The state of the recording
 */
export async function getRecording(
    selected: string,
    instances: HistoryInstance[],
    meters: Meter[],
    access: RecordingAccess,
): Promise<Recording> {
    const instance = instances.find(({ id }) => id === selected) || { id: selected, alive: false };
    const ids = meters.map(({ id }) => id);
    const house = meters.filter(({ metered }) => !metered).map(({ id }) => id);
    const recorded = selected ? await recordedBy(instance, ids, access) : new Map<string, RecordingState>();
    const result: Recording = {
        instance: selected,
        alive: instance.alive,
        meters: meters.map(meter => ({ ...meter, recorded: recorded.get(meter.id) || 'off' })),
    };
    if (house.length && (!result.alive || !house.every(id => recorded.get(id) === 'on'))) {
        for (const other of instances) {
            if (other.id !== selected && other.alive) {
                const found = await recordedBy(other, house, access);
                if (house.every(id => found.get(id) === 'on')) {
                    result.alternative = other.id;
                    break;
                }
            }
        }
    }
    return result;
}

/**
 * Switches on the recording of every change of states
 *
 * @param instance ID of the running history instance
 * @param ids IDs of the states
 * @param access Access to ioBroker
 */
export async function enableRecording(instance: string, ids: string[], access: RecordingAccess): Promise<void> {
    for (const id of ids) {
        let options = {};
        if (isRecorder(instance)) {
            options = { filter: 'all' };
        } else if (!(await access.custom(id, instance))) {
            // Settings that the user made before are kept
            options = { ...RECORD_OPTIONS };
        }
        const answer = await access.send(instance, 'enableHistory', { id, options });
        const error = answer instanceof Error ? answer.message : (answer as { error?: unknown } | null)?.error;
        if (error) {
            throw new Error(`${id}: ${typeof error === 'string' ? error : JSON.stringify(error)}`);
        }
    }
}
