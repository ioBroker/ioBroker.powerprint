import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Circuit } from './circuit';
import { emptyModel, Engine, EngineError } from './engine';
import { replay } from './replay';
import { randomizer, simulate, type SimulatedConsumer } from './simulation.test';
import { Storage } from './storage';
import type { Candidate, RawRun } from './types';

const DAY = 86_400;
const DETECTION = { minStep: 50, settleMs: 4000, tolerance: 0.15, maxRunMs: DAY * 1000 };
const OPTIONS = { minRunMs: 8000, minRuns: 3, retentionDays: 60 };

function midnight(daysAgo: number): number {
    const date = new Date();
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAgo).getTime();
}

// Consumers of a small household for some days
function household(days: number, random: () => number): Record<string, SimulatedConsumer> {
    const fridge: [number, number][] = [];
    for (let s = 600; s < days * DAY; s += 2700 + random() * 600) {
        fridge.push([Math.round(s), Math.round(s + 840 + random() * 180)]);
    }
    const kettle: [number, number][] = [];
    const heater: [number, number][] = [];
    for (let day = 0; day < days; day++) {
        for (const hour of [7, 10, 15, 19]) {
            const start = Math.round((day * 24 + hour) * 3600 + random() * 2400);
            kettle.push([start, start + Math.round(110 + random() * 90)]);
        }
        const start = Math.round((day * 24 + 5) * 3600 + random() * 900);
        heater.push([start, start + Math.round(3000 + random() * 900)]);
    }
    return {
        fridge: { power: 95, runs: fridge, inrush: 5 },
        kettle: { power: 2150, runs: kettle },
        heater: { power: 1450, runs: heater },
    };
}

function detect(
    days: number,
    start: number,
    seed: number,
): { runs: RawRun[]; consumers: ReturnType<typeof household> } {
    const random = randomizer(seed);
    const consumers = household(days, random);
    const circuit = new Circuit('total', [{ id: 'm', factor: 1, metered: false, main: true }], DETECTION);
    const values = simulate('m', start, days * DAY, 5, Object.values(consumers), 180, 6, random);
    return { runs: replay(circuit, values, start, start + days * DAY * 1000, 5000), consumers };
}

function byPower(candidates: Candidate[], power: number): Candidate {
    const found = candidates.find(c => Math.abs(c.power - power) < power * 0.06);
    assert.ok(found, `no candidate with ${power} W in ${candidates.map(c => Math.round(c.power)).join(', ')}`);
    return found;
}

function raw(start: number, seconds: number, power: number): RawRun {
    return { start, end: start + seconds * 1000, power, inrush: 1, riseId: 0 };
}

describe('learning and recognition', () => {
    const start = midnight(6);
    const { runs, consumers } = detect(5, start, 42);

    function learned(): Engine {
        const engine = new Engine(emptyModel(), OPTIONS);
        engine.importRuns('total', runs);
        return engine;
    }

    it('finds every consumer of the house and nothing else', () => {
        const candidates = learned().candidates;
        assert.equal(candidates.length, 3, candidates.map(c => `${c.power} W x ${c.runs}`).join(', '));
        for (const [name, power] of [
            ['fridge', 95],
            ['kettle', 2150],
            ['heater', 1450],
        ] as const) {
            const candidate = byPower(candidates, power);
            const real = consumers[name].runs.length;
            assert.ok(candidate.runs >= real * 0.9 && candidate.runs <= real, `${name}: ${candidate.runs} of ${real}`);
            const energy = consumers[name].runs.reduce((sum, [a, b]) => sum + ((b - a) * power) / 3600, 0);
            const estimated = candidate.share * runs.reduce((s, r) => s + (r.power * (r.end - r.start)) / 3_600_000, 0);
            assert.ok(Math.abs(estimated - energy) < energy * 0.1, `${name}: ${estimated} instead of ${energy} Wh`);
        }
    });

    it('guesses what the consumers are', () => {
        const candidates = learned().candidates;
        assert.equal(byPower(candidates, 95).kinds[0], 'fridge');
        assert.equal(byPower(candidates, 2150).kinds[0], 'kettle');
    });

    it('keeps the IDs of the candidates when new runs arrive', () => {
        const engine = learned();
        const before = engine.candidates.map(c => c.id).sort();
        engine.importRuns('total', detect(1, midnight(1), 7).runs);
        assert.deepEqual(engine.candidates.map(c => c.id).sort(), before);
    });

    it('imports the same data only once', () => {
        const engine = learned();
        assert.equal(engine.importRuns('total', runs), 0);
    });

    it('recognizes a confirmed device live and counts its energy', () => {
        const engine = learned();
        const device = engine.confirm([byPower(engine.candidates, 2150).id], { name: 'Wasserkocher Küche' }, false);
        assert.equal(device.id, 'wasserkocher_kueche');
        assert.equal(device.totalWh, 0);

        const now = Date.now() - 600_000;
        const opened = { id: 1, ts: now, power: 2140, inrush: 1 };
        assert.deepEqual([...engine.apply('total', { opened, closed: [], dropped: [] }).devices], [device.id]);
        assert.equal(engine.activeDevices[0].power, 2140);

        const change = engine.apply('total', {
            closed: [{ start: now, end: now + 150_000, power: 2140, inrush: 1, riseId: 1 }],
            dropped: [],
        });
        assert.equal(change.runs[0].deviceId, device.id);
        assert.equal(engine.activeDevices.length, 0);
        assert.ok(Math.abs(device.totalWh - 89.17) < 0.1, `${device.totalWh} Wh`);
        assert.equal(device.totalRuns, 1);
    });

    it('recognizes a consumer that is already on while it gets its name', () => {
        const engine = learned();
        const rise = { id: 1, ts: Date.now() - 60_000, power: 2140, inrush: 1 };
        engine.apply('total', { opened: rise, closed: [], dropped: [] });
        assert.equal(engine.activeDevices.length, 0);
        const device = engine.confirm([byPower(engine.candidates, 2150).id], { name: 'Kettle' }, false);
        assert.deepEqual(engine.switchOn('total', [rise]), [device.id]);
        assert.deepEqual(engine.switchOn('total', [rise]), []);
        assert.equal(engine.activeDevices.length, 1);
    });

    it('corrects the live guess with the duration', () => {
        const engine = new Engine(emptyModel(), OPTIONS);
        const hour = 3_600_000;
        const base = midnight(4);
        engine.importRuns('total', [
            ...Array.from({ length: 12 }, (_, i) => raw(base + i * hour, 120 + i, 2000 + i)),
            ...Array.from({ length: 12 }, (_, i) => raw(base + (i + 24) * hour, 2400 + i, 2010 + i)),
        ]);
        const [long, short] = [...engine.candidates].sort((a, b) => b.duration - a.duration);
        const kettle = engine.confirm([short.id], { name: 'Kettle' }, false);
        const boiler = engine.confirm([long.id], { name: 'Boiler' }, false);
        const now = Date.now() - hour;
        engine.apply('total', { opened: { id: 5, ts: now, power: 2004, inrush: 1 }, closed: [], dropped: [] });
        assert.equal(engine.activeDevices[0].deviceId, kettle.id);
        const change = engine.apply('total', { closed: [{ ...raw(now, 2405, 2004), riseId: 5 }], dropped: [] });
        assert.deepEqual([...change.devices].sort(), [boiler.id, kettle.id]);
        assert.equal(kettle.totalRuns, 0);
        assert.equal(boiler.totalRuns, 1);
    });

    it('counts the past only if wanted and takes it back with a correction', () => {
        const engine = learned();
        const device = engine.confirm([byPower(engine.candidates, 1450).id], { name: 'Heater' }, true);
        const runsBefore = device.totalRuns;
        const before = device.totalWh;
        assert.ok(runsBefore >= 4);
        const run = engine.model.runs.find(r => r.deviceId === device.id)!;
        engine.correct(run.id, null);
        assert.equal(device.totalRuns, runsBefore - 1);
        assert.ok(Math.abs(before - device.totalWh - run.energy) < 0.01);
        engine.correct(run.id, device.id);
        assert.equal(run.deviceId, device.id);
    });

    it('makes a new device out of one run and recognizes it from then on', () => {
        const engine = new Engine(emptyModel(), OPTIONS);
        const now = Date.now() - 600_000;
        // Two coffees and something else
        const { runs } = engine.apply('total', {
            closed: [raw(now, 22, 1176), raw(now + 60_000, 16, 1149), raw(now + 120_000, 300, 700)],
            dropped: [],
        });
        const icon = 'data:image/svg+xml;base64,PHN2Zy8+';
        const device = engine.nameRun(runs[0].id, { name: 'Coffee', icon }, false);
        assert.equal(device.icon, icon);
        assert.deepEqual(
            runs.map(run => run.deviceId),
            [device.id, device.id, undefined],
        );
        assert.equal(runs[0].manual, true);
        // Only the energy of the named run counts, the others only if the user wants it
        assert.equal(device.totalRuns, 1);
        assert.ok(Math.abs(device.totalWh - runs[0].energy) < 0.01);

        const change = engine.apply('total', { closed: [raw(now + 500_000, 25, 1160)], dropped: [] });
        assert.equal(change.runs[0].deviceId, device.id);
        assert.equal(device.totalRuns, 2);
    });

    it('moves a run from the wrong device to a new one', () => {
        const engine = learned();
        const wrong = engine.confirm([byPower(engine.candidates, 2150).id], { name: 'Heater' }, true);
        const before = wrong.totalRuns;
        const run = engine.model.runs.find(r => r.deviceId === wrong.id)!;
        const right = engine.nameRun(run.id, { name: 'Kettle' }, false);
        assert.equal(run.deviceId, right.id);
        assert.equal(wrong.totalRuns, before - 1);
        assert.equal(right.totalRuns, 1);
        assert.throws(() => engine.nameRun('nothing', { name: 'X' }, false), /There is no run/);
    });

    it('checks the icon before it changes something', () => {
        const engine = learned();
        const [{ id }] = engine.candidates;
        for (const icon of ['http://example.com/a.png', `data:image/png;base64,${'A'.repeat(100_000)}`]) {
            assert.throws(() => engine.confirm([id], { name: 'X', icon }, false), /icon must be/);
        }
        assert.equal(engine.model.devices.length, 0);
        const device = engine.confirm([id], { name: 'X', icon: 'data:image/png;base64,AA' }, false);
        engine.rename(device.id, 'Y');
        assert.equal(device.icon, 'data:image/png;base64,AA');
        engine.rename(device.id, 'Y', 'data:image/png;base64,BB');
        assert.equal(device.icon, 'data:image/png;base64,BB');
    });

    it('hides ignored candidates and shows them again', () => {
        const engine = learned();
        const { id } = byPower(engine.candidates, 95);
        engine.ignore(id);
        assert.equal(engine.candidates.length, 2);
        engine.importRuns('total', detect(1, midnight(1), 9).runs);
        assert.equal(engine.candidates.filter(c => c.power < 200).length, 0);
        engine.restore(id);
        assert.equal(engine.candidates.length, 3);
    });

    it('merges devices and releases the runs of a deleted one', () => {
        const engine = learned();
        const a = engine.confirm([byPower(engine.candidates, 1450).id], { name: 'A' }, true);
        const b = engine.confirm([byPower(engine.candidates, 2150).id], { name: 'B' }, true);
        const sum = a.totalWh + b.totalWh;
        const merged = engine.merge(a.id, b.id);
        assert.equal(merged.fingerprints.length, 2);
        assert.ok(Math.abs(merged.totalWh - sum) < 0.01);
        engine.deleteDevice(b.id);
        assert.equal(engine.candidates.length, 3);
    });

    it('sums up the energy of a period', () => {
        const engine = learned();
        const device = engine.confirm([byPower(engine.candidates, 95).id], { name: 'Fridge' }, true);
        const total = Object.values(device.days).reduce((sum, day) => sum + day.wh, 0);
        const year = engine.energyOf(device.id, 'year') + engine.energyOf(device.id, 'year', true);
        assert.ok(Math.abs(total - year) < 0.01);
        const yesterday = engine.energyOf(device.id, 'day', true, midnight(1) + 1000);
        assert.ok(yesterday > 0 && yesterday < total);
    });

    it('refuses unknown IDs and empty names', () => {
        const engine = learned();
        assert.throws(() => engine.confirm(['nothing'], { name: 'X' }, false), EngineError);
        assert.throws(() => engine.confirm([engine.candidates[0].id], { name: '  ' }, false), /needs a name/);
        assert.throws(() => engine.device('nothing'), EngineError);
    });

    it('learns several thousand runs in a short time', () => {
        const engine = new Engine(emptyModel(), OPTIONS);
        const random = randomizer(8);
        const base = midnight(50);
        for (let i = 0; i < 10_000; i++) {
            const power = 60 * 1.06 ** Math.floor(random() * 60);
            engine.model.runs.push({
                id: `${i}`,
                channel: 'total',
                start: base + i * 400_000,
                end: base + i * 400_000 + 60_000 * (1 + random() * 60),
                power,
                inrush: 1,
                energy: 10,
            });
        }
        const begin = performance.now();
        assert.ok(engine.candidates.length > 10);
        const elapsed = performance.now() - begin;
        assert.ok(elapsed < 1500, `${elapsed} ms`);
    });
});

describe('storage', () => {
    let dir = '';
    beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), 'powerprint-'))));
    afterEach(() => rm(dir, { recursive: true, force: true }));

    it('returns an empty model first and later the stored one', async () => {
        const storage = new Storage(join(dir, 'new'));
        assert.deepEqual(await storage.load(), emptyModel());
        const engine = new Engine(emptyModel(), OPTIONS);
        engine.importRuns(
            'total',
            [1, 2, 3].map(i => raw(midnight(i), 200, 2000)),
        );
        engine.confirm([engine.candidates[0].id], { name: 'Kettle' }, true);
        await Promise.all([storage.save(engine.model), storage.save(engine.model)]);
        assert.deepEqual(await storage.load(), JSON.parse(JSON.stringify(engine.model)));
    });

    it('keeps a damaged file', async () => {
        await writeFile(join(dir, 'model.json'), '{');
        const storage = new Storage(dir);
        await assert.rejects(storage.load());
        await storage.quarantine();
        assert.match((await readdir(dir))[0], /^model\.broken-/);
        assert.deepEqual(await storage.load(), emptyModel());
    });
});
