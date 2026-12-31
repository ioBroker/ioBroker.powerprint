import assert from 'node:assert/strict';
import { buildCircuits, isMeasured, unitFactor, type SourceRow } from './sources';

function row(oid: string, kind: SourceRow['kind'], phase = 'total', enabled = true): SourceRow {
    return { enabled, name: oid, oid, kind, phase };
}

describe('sources', () => {
    it('knows the usual units', () => {
        assert.deepEqual(['W', 'kW', undefined].map(unitFactor), [1, 1000, 1]);
    });

    it('gives every state its sign and unit', () => {
        const circuits = buildCircuits(
            [
                row('grid', 'grid'),
                row('out', 'gridExport'),
                row('pv', 'production'),
                row('off', 'grid', 'total', false),
            ],
            [{ enabled: true, name: 'Dryer', oid: 'plug', phase: 'total' }],
            new Map([['pv', 'kW']]),
        );
        assert.deepEqual(circuits.get('total'), [
            { id: 'grid', factor: 1, metered: false, main: true },
            { id: 'out', factor: -1, metered: false, main: false },
            { id: 'pv', factor: 1000, metered: false, main: false },
            { id: 'plug', factor: 1, metered: true, main: false },
        ]);
    });

    it('separates the phases and leaves out those without a main meter', () => {
        const circuits = buildCircuits(
            [row('l1', 'grid', 'L1'), row('l2', 'consumption', 'L2'), row('pv', 'production', 'L3')],
            [],
            new Map(),
        );
        assert.deepEqual([...circuits.keys()], ['L1', 'L2']);
    });

    it('takes unconfirmed values only from states without an adapter that confirms them', () => {
        assert.equal(isMeasured('shelly.0.meter.power', true), true);
        assert.equal(isMeasured('shelly.0.meter.power', false), false);
        assert.equal(isMeasured('0_userdata.0.power', false), true);
        assert.equal(isMeasured('alias.0.power', false), true);
        assert.equal(isMeasured('javascript.0.power', false), true);
    });
});
