import assert from 'node:assert/strict';
import { enableRecording, getRecording, type Meter, type RecordingAccess, type StateSettings } from './recording';

describe('recording of the meters', () => {
    const meters: Meter[] = [
        { id: 'a.0.house', name: 'House', metered: false },
        { id: 'a.0.boiler', name: 'Boiler', metered: true },
    ];

    /**
     * Every history instance with its recorded states. No answer to messages if it is null
     *
     * @param recorded Recorded states of every instance
     * @param custom Settings of the states
     */
    function fake(
        recorded: Record<string, string[] | null>,
        custom: Record<string, StateSettings> = {},
    ): RecordingAccess & { sent: [string, string, object][] } {
        const sent: [string, string, object][] = [];
        return {
            sent,
            send: (instance, command, message) => {
                sent.push([instance, command, message]);
                const ids = recorded[instance];
                if (!ids) {
                    return Promise.reject(new Error('Timeout exceeded'));
                }
                return Promise.resolve(
                    command === 'getEnabledDPs'
                        ? Object.fromEntries(ids.map(id => [id, { enabled: true }]))
                        : { success: true },
                );
            },
            custom: (id, instance) => Promise.resolve(custom[`${instance} ${id}`]),
        };
    }

    it('tells which meters are missing', async () => {
        const access = fake({ 'history.0': ['a.0.house', 'x.0.other'] });
        const result = await getRecording('history.0', [{ id: 'history.0', alive: true }], meters, access);
        assert.deepEqual(
            result.meters.map(({ name, recorded }) => [name, recorded]),
            [
                ['House', 'on'],
                ['Boiler', 'off'],
            ],
        );
        assert.equal(result.alive, true);
        assert.equal(result.alternative, undefined);
    });

    it('uses the settings of the states if the instance does not answer', async () => {
        const custom = { 'sql.0 a.0.house': { enabled: true }, 'sql.0 a.0.boiler': { enabled: false } };
        for (const alive of [true, false]) {
            const result = await getRecording(
                'sql.0',
                [{ id: 'sql.0', alive }],
                meters,
                fake({ 'sql.0': null }, custom),
            );
            assert.deepEqual(
                result.meters.map(({ recorded }) => recorded),
                ['on', 'off'],
            );
        }
    });

    it('proposes another instance only if it is suitable', async () => {
        const instances = [
            { id: 'recorder.0', alive: true },
            { id: 'history.0', alive: true },
            { id: 'sql.0', alive: false },
            { id: 'influxdb.0', alive: true },
        ];
        const access = fake({
            'recorder.0': ['a.0.house', 'a.0.boiler'],
            'history.0': ['a.0.boiler'],
            'influxdb.0': ['a.0.house'],
        });
        const result = await getRecording('recorder.0', instances, meters, access);
        assert.equal(result.meters[0].recorded, 'coarse');
        assert.equal(result.alternative, 'influxdb.0');
        assert.equal((await getRecording('history.0', instances, meters, access)).alternative, 'influxdb.0');
        assert.equal((await getRecording('influxdb.0', instances, meters, access)).alternative, undefined);
        assert.equal((await getRecording('', instances, meters, access)).alternative, 'influxdb.0');
        assert.equal((await getRecording('history.0', instances.slice(0, 2), meters, access)).alternative, undefined);
    });

    it('accepts the recorder if it stores every change', async () => {
        const instances = [{ id: 'recorder.0', alive: true }];
        const access = {
            ...fake({}),
            send: () => Promise.resolve({ 'a.0.house': { cls: 'discrete' }, 'a.0.boiler': { cls: 'aggregated' } }),
        };
        const states = async (used: RecordingAccess): Promise<string[]> =>
            (await getRecording('recorder.0', instances, meters, used)).meters.map(({ recorded }) => recorded);
        assert.deepEqual(await states(access), ['on', 'coarse']);
        const custom = {
            'recorder.0 a.0.house': { enabled: true, filter: 'auto' },
            'recorder.0 a.0.boiler': { enabled: true, filter: 'all' },
        };
        const silent = fake({ 'recorder.0': null }, custom);
        assert.deepEqual(await states(silent), ['coarse', 'on']);

        const enabling = fake({ 'recorder.0': [] }, custom);
        await enableRecording('recorder.0', ['a.0.house'], enabling);
        assert.deepEqual(enabling.sent[0][2], { id: 'a.0.house', options: { filter: 'all' } });
    });

    it('switches the recording on and keeps earlier settings', async () => {
        const access = fake({ 'history.0': [] }, { 'history.0 a.0.boiler': { enabled: false } });
        await enableRecording('history.0', ['a.0.house', 'a.0.boiler'], access);
        assert.deepEqual(
            access.sent.map(([, command]) => command),
            ['enableHistory', 'enableHistory'],
        );
        const [house, boiler] = access.sent.map(([, , message]) => message as { id: string; options: object });
        assert.equal((house.options as { changesOnly: boolean }).changesOnly, true);
        assert.deepEqual(boiler, { id: 'a.0.boiler', options: {} });
    });

    it('reports an error of the history instance', async () => {
        const access = { ...fake({}), send: () => Promise.resolve({ error: 'Invalid call' }) };
        await assert.rejects(enableRecording('history.0', ['a.0.house'], access), /a\.0\.house: Invalid call/);
        await assert.rejects(enableRecording('history.0', ['a.0.house'], fake({ 'history.0': null })), /Timeout/);
    });
});
