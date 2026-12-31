import assert from 'node:assert/strict';
import { Circuit } from './circuit';
import { learnFromHistory } from './historyLearner';
import { randomizer, simulate } from './simulation.test';

describe('learning from recorded data', () => {
    const start = new Date(2026, 5, 1).getTime();
    const day = 86_400_000;
    const runs: [number, number][] = [
        [3000, 3300],
        // over the border between two requests
        [21_500, 21_900],
        [70_000, 70_200],
    ];
    const values = simulate('m', start, 86_400, 1, [{ power: 1800, runs }], 300, 5, randomizer(1));

    function newCircuit(): Circuit {
        return new Circuit('total', [{ id: 'm', factor: 1, metered: false, main: true }], {
            minStep: 50,
            settleMs: 4000,
            tolerance: 0.15,
            maxRunMs: day,
        });
    }

    it('reads everything, also if one request does not return all values', async () => {
        const progress: number[] = [];
        const result = await learnFromHistory({
            circuits: [newCircuit()],
            from: start,
            to: start + day,
            stepMs: 2000,
            read: (_id, from, to, limit) =>
                Promise.resolve(values.filter(v => v.ts >= from && v.ts <= to).slice(0, limit)),
            progress: share => progress.push(share) > 0,
        });
        assert.equal(result.values, 86_400);
        assert.equal(result.runs.get('total')?.length, 3);
        assert.deepEqual(result.empty, []);
        assert.equal(progress[progress.length - 1], 1);
    });

    it('reports states without recorded values', async () => {
        const circuit = newCircuit();
        circuit.sources.push({ id: 'boiler', factor: 1, metered: true, main: false });
        const { empty } = await learnFromHistory({
            circuits: [circuit],
            from: start,
            to: start + day / 4,
            stepMs: 2000,
            read: (id, from, to, limit) =>
                Promise.resolve(id === 'm' ? values.filter(v => v.ts >= from && v.ts <= to).slice(0, limit) : []),
            progress: () => true,
        });
        assert.deepEqual(empty, ['boiler']);
    });

    it('can be stopped', async () => {
        let requests = 0;
        await learnFromHistory({
            circuits: [newCircuit()],
            from: start,
            to: start + day,
            stepMs: 2000,
            read: () => {
                requests++;
                return Promise.resolve([]);
            },
            progress: () => false,
        });
        assert.equal(requests, 1);
    });
});
