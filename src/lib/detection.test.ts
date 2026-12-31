import assert from 'node:assert/strict';
import { Circuit, type CircuitSource, type DetectionOptions } from './circuit';
import { replay, type RecordedValue } from './replay';
import { randomizer, simulate } from './simulation.test';

const OPTIONS: DetectionOptions = { minStep: 50, settleMs: 4000, tolerance: 0.15, maxRunMs: 86_400_000 };
const START = new Date(2026, 5, 1).getTime();
const METER: CircuitSource = { id: 'meter', factor: 1, metered: false, main: true };
const PLUG: CircuitSource = { id: 'plug', factor: 1, metered: true, main: false };

function newCircuit(sources = [METER]): Circuit {
    return new Circuit('total', sources, OPTIONS);
}

describe('detection of runs', () => {
    it('finds a single run with its power, duration and peak', () => {
        const values = simulate(
            'meter',
            START,
            1200,
            1,
            [{ power: 120, runs: [[300, 900]], inrush: 6 }],
            200,
            5,
            randomizer(1),
        );
        const runs = replay(newCircuit(), values, START, START + 1_200_000, 1000);
        assert.equal(runs.length, 1);
        assert.ok(Math.abs(runs[0].power - 120) < 5, `power ${runs[0].power}`);
        assert.ok(Math.abs(runs[0].end - runs[0].start - 600_000) <= 3000);
        assert.ok(runs[0].inrush > 4, `inrush ${runs[0].inrush}`);
    });

    it('separates consumers that overlap', () => {
        const values = simulate(
            'meter',
            START,
            3000,
            1,
            [
                { power: 2000, runs: [[500, 680]] },
                { power: 100, runs: [[300, 1500]] },
                { power: 700, runs: [[600, 1200]] },
            ],
            250,
            6,
            randomizer(2),
        );
        const powers = replay(newCircuit(), values, START, START + 3_000_000, 1000).map(run => run.power);
        assert.deepEqual(
            powers.map(power => Math.round(power / 100) * 100),
            [2000, 700, 100],
        );
    });

    it('splits a common start and a common end', () => {
        const together = simulate(
            'meter',
            START,
            2000,
            1,
            [
                { power: 1200, runs: [[300, 600]] },
                { power: 500, runs: [[300, 1000]] },
                { power: 900, runs: [[1200, 1600]] },
                { power: 300, runs: [[1300, 1600]] },
            ],
            200,
            4,
            randomizer(3),
        );
        const runs = replay(newCircuit(), together, START, START + 2_000_000, 1000);
        assert.deepEqual(
            runs.map(run => Math.round(run.power / 100) * 100),
            [1200, 500, 900, 300],
        );
    });

    it('ignores a short spike and a slow drift', () => {
        const values: RecordedValue[] = [];
        for (let s = 0; s < 3600; s++) {
            values.push({ id: 'meter', ts: START + s * 1000, val: 200 + s * 0.2 + (s === 1000 ? 1500 : 0) });
        }
        const circuit = newCircuit();
        assert.deepEqual(replay(circuit, values, START, START + 3_600_000, 1000), []);
        assert.equal(circuit.pairer.open.length, 0);
    });

    it('works with a meter that reports only every 15 s', () => {
        const values = simulate(
            'meter',
            START,
            7200,
            15,
            [
                {
                    power: 2100,
                    runs: [
                        [1007, 1307],
                        [4001, 4241],
                    ],
                },
            ],
            300,
            8,
            randomizer(4),
        );
        const circuit = newCircuit();
        const runs = replay(circuit, values, START, START + 7_200_000, 2000);
        assert.equal(circuit.updateInterval, 15_000);
        assert.equal(runs.length, 2);
        assert.ok(runs.every(run => Math.abs(run.power - 2100) < 50));
    });

    for (const [text, delay] of [
        ['later', 40],
        ['earlier', -25],
    ] as const) {
        it(`does not report a metered consumer whose own meter answers ${text}`, () => {
            const random = randomizer(5);
            const meter = simulate('meter', START, 2400, 1, [{ power: 1500, runs: [[600, 1500]] }], 200, 4, random);
            const plug = simulate(
                'plug',
                START,
                2400,
                1,
                [{ power: 1500, runs: [[600 + delay, 1500 + delay]] }],
                0,
                0,
                random,
            );
            const values = [...meter, ...plug].sort((a, b) => a.ts - b.ts);
            const circuit = newCircuit([METER, PLUG]);
            assert.deepEqual(replay(circuit, values, START, START + 2_400_000, 1000), []);
            assert.equal(circuit.pairer.open.length, 0);
        });
    }

    it('adds the production to the grid power', () => {
        const values: RecordedValue[] = [];
        for (let s = 0; s < 1800; s++) {
            const production = s >= 900 ? 1.2 : 0.2;
            const house = s >= 300 && s < 600 ? 2200 : 200;
            values.push({ id: 'pv', ts: START + s * 1000, val: production });
            values.push({ id: 'meter', ts: START + s * 1000, val: house - production * 1000 });
        }
        const circuit = newCircuit([METER, { id: 'pv', factor: 1000, metered: false, main: false }]);
        const runs = replay(circuit, values, START, START + 1_800_000, 1000);
        assert.equal(runs.length, 1);
        assert.equal(Math.round(runs[0].power), 2000);
    });

    it('starts again after a gap in the data', () => {
        const values = simulate('meter', START, 600, 1, [{ power: 800, runs: [[300, 9999]] }], 200, 3, randomizer(6));
        const circuit = newCircuit();
        replay(circuit, values, START, START + 600_000, 1000);
        assert.equal(circuit.pairer.open.length, 1);
        assert.deepEqual(replay(circuit, [], START + 600_000, START + 3_000_000, 2000), []);
        assert.equal(circuit.pairer.open.length, 0);
    });
});
