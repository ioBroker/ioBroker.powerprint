import type { ActiveDevice } from './engine';
import { dayOf } from './stats';
import type { Device, Run } from './types';

/** Definition of a state of a device. The name is a key of admin/i18n */
interface StateDefinition {
    name: string;
    type: 'boolean' | 'number';
    role: string;
    unit?: string;
    def: boolean | number;
}

/** All states of a device */
export const DEVICE_STATES: Record<string, StateDefinition> = {
    on: { name: 'state_on', type: 'boolean', role: 'indicator.working', def: false },
    power: { name: 'state_power', type: 'number', role: 'value.power.consumed', unit: 'W', def: 0 },
    energyToday: { name: 'state_energyToday', type: 'number', role: 'value.energy.consumed', unit: 'kWh', def: 0 },
    energyTotal: { name: 'state_energyTotal', type: 'number', role: 'value.energy.consumed', unit: 'kWh', def: 0 },
    runsToday: { name: 'state_runsToday', type: 'number', role: 'value', def: 0 },
    lastStart: { name: 'state_lastStart', type: 'number', role: 'value.time', def: 0 },
    lastDuration: { name: 'state_lastDuration', type: 'number', role: 'value.timer', unit: 's', def: 0 },
    lastEnergy: { name: 'state_lastEnergy', type: 'number', role: 'value.energy.consumed', unit: 'Wh', def: 0 },
    confidence: { name: 'state_confidence', type: 'number', role: 'value', unit: '%', def: 0 },
};

function round(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}

/**
 * Present values of the states of a device
 *
 * @param device The device
 * @param active What is on now, of this device only
 * @param last The last run of the device
 * @param now The present time in ms
 * @returns The value of every state. States without a value are left out
 */
export function deviceValues(
    device: Device,
    active: ActiveDevice[],
    last: Run | undefined,
    now: number,
): Record<string, boolean | number> {
    const today = device.days[dayOf(now)];
    const values: Record<string, boolean | number> = {
        on: active.length > 0,
        power: Math.round(active.reduce((sum, a) => sum + a.power, 0)),
        energyToday: round((today?.wh ?? 0) / 1000, 3),
        energyTotal: round(device.totalWh / 1000, 3),
        runsToday: today?.runs ?? 0,
    };
    if (active.length) {
        values.lastStart = Math.min(...active.map(a => a.since));
        values.confidence = Math.round(Math.min(...active.map(a => a.confidence)) * 100);
    } else if (last) {
        values.lastStart = last.start;
        values.confidence = Math.round((last.confidence ?? 0) * 100);
    }
    if (last) {
        values.lastDuration = Math.round((last.end - last.start) / 1000);
        values.lastEnergy = round(last.energy, 1);
    }
    return values;
}
