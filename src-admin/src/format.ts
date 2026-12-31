import { I18n } from '@iobroker/gui-components';

function number(value: number, digits: number): string {
    return value.toLocaleString(I18n.getLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatPower(watt: number): string {
    return Math.abs(watt) >= 10_000 ? `${number(watt / 1000, 1)} kW` : `${number(watt, 0)} W`;
}

export function formatEnergy(wh: number): string {
    if (Math.abs(wh) >= 1000) {
        return `${number(wh / 1000, wh >= 100_000 ? 0 : 1)} kWh`;
    }
    return `${number(wh, wh > 0 && wh < 10 ? 1 : 0)} Wh`;
}

export function formatDuration(seconds: number): string {
    if (seconds < 90) {
        return `${Math.round(seconds)} s`;
    }
    if (seconds < 5400) {
        return `${Math.round(seconds / 60)} min`;
    }
    return `${number(seconds / 3600, 1)} h`;
}

export function formatTime(ts: number): string {
    return new Date(ts).toLocaleString(I18n.getLanguage(), {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function formatClock(ts: number): string {
    return new Date(ts).toLocaleTimeString(I18n.getLanguage(), { hour: '2-digit', minute: '2-digit' });
}

export function formatNumber(value: number): string {
    return number(value, value < 10 ? 1 : 0);
}

/** Local day as YYYY-MM-DD, like the keys of Device.days */
export function dayKey(date: Date): string {
    return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
}

/** Name of a circuit, empty for the whole house */
export function channelName(channel: string): string {
    return channel === 'total' ? '' : channel;
}
