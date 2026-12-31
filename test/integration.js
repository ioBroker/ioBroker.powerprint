const path = require('node:path');
const assert = require('node:assert/strict');
const { tests } = require('@iobroker/testing');

const METER = '0_userdata.0.power';
/** This instance does not exist */
const NO_HISTORY = 'history.99';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Recognition with a simulated meter', getHarness => {
            let harness;
            let timer;
            let power = 200;

            const send = (command, message) =>
                new Promise(resolve => harness.sendTo('powerprint.0', command, message || {}, resolve));
            const value = async id => (await harness.states.getStateAsync(`powerprint.0.${id}`))?.val;

            /** Waits until a condition is met, at most 30 s */
            async function until(text, condition) {
                for (let i = 0; i < 100; i++) {
                    if (await condition()) {
                        return;
                    }
                    await wait(300);
                }
                assert.fail(`Timeout: ${text}`);
            }

            before(async function () {
                this.timeout(60000);
                harness = getHarness();
                await harness.objects.setObjectAsync(METER, {
                    type: 'state',
                    common: {
                        name: 'Power',
                        type: 'number',
                        role: 'value.power.consumed',
                        unit: 'W',
                        read: true,
                        write: false,
                    },
                    native: {},
                });
                const writeMeter = () =>
                    harness.states.setStateAsync(METER, {
                        val: power + Math.round(Math.random() * 6),
                        ack: true,
                        from: 'system.adapter.test.0',
                    });
                // Devices of learned data that got lost: only the one with settings of the user has to stay
                for (const [id, custom] of [
                    ['lost', { 'history.99': { enabled: true } }],
                    ['gone', undefined],
                ]) {
                    await harness.objects.setObjectAsync(`powerprint.0.devices.${id}`, {
                        type: 'device',
                        common: { name: id },
                        native: {},
                    });
                    await harness.objects.setObjectAsync(`powerprint.0.devices.${id}.power`, {
                        type: 'state',
                        common: { name: id, type: 'number', role: 'value.power', read: true, write: false, custom },
                        native: {},
                    });
                }
                await writeMeter();
                timer = setInterval(writeMeter, 500);
                await harness.changeAdapterConfig('powerprint', {
                    native: {
                        sources: [{ enabled: true, name: 'House', oid: METER, kind: 'consumption', phase: 'total' }],
                        settleTime: 2,
                        sampleInterval: 1,
                        minRunTime: 2,
                        historyInstance: NO_HISTORY,
                    },
                });
                await harness.startAdapterAndWait(true);
            });

            after(() => clearInterval(timer));

            it('describes itself and has no problems', async () => {
                const { help, commands } = await send('help');
                assert.ok(help.length > 100);
                assert.ok(commands.every(({ command }) => help.includes(command) || command === 'help'));
                assert.deepEqual(await send('getHealth'), []);
                const { usages } = await send('getStateUsages', {});
                assert.deepEqual(
                    usages.map(usage => usage.id),
                    [METER],
                );
                const recording = await send('getRecording');
                assert.equal(recording.instance, NO_HISTORY);
                assert.equal(recording.alive, false);
                assert.deepEqual(recording.meters, [{ id: METER, name: 'House', metered: false, recorded: 'off' }]);
                assert.equal((await send('enableRecording', { ids: [METER] })).reason, 'NOT_CONNECTED');
                assert.equal((await send('learnHistory', { days: 1 })).reason, 'NOT_CONNECTED');
                assert.equal((await send('nonsense')).reason, 'UNKNOWN_COMMAND');
                assert.equal((await send('renameDevice', { id: 'nothing', name: 'x' })).reason, 'NOT_FOUND');
            });

            it('keeps objects of unknown devices only if they have custom settings', async () => {
                await until(
                    'the objects are removed',
                    async () => !(await harness.objects.getObjectAsync('powerprint.0.devices.gone')),
                );
                assert.equal(await harness.objects.getObjectAsync('powerprint.0.devices.gone.power'), null);
                const kept = await harness.objects.getObjectAsync('powerprint.0.devices.lost.power');
                assert.ok(kept.common.custom['history.99']);
            });

            it('teaches a device, recognizes it and removes it', async function () {
                this.timeout(180000);
                await wait(5000);
                assert.deepEqual(await send('startTeaching', { name: 'Kettle' }), { result: 'ok' });
                assert.equal(await value('teaching.active'), true);
                await wait(2000);
                power = 2200;
                await wait(12000);
                power = 200;
                await wait(6000);
                await send('stopTeaching');
                await until('teaching is done', async () => (await value('teaching.result')) === 'done');

                const { devices } = await send('getOverview');
                assert.equal(devices.length, 1);
                const { id } = devices[0];
                assert.ok(Math.abs(devices[0].fingerprints[0].power - 2000) < 60);
                assert.equal((await harness.objects.getObjectAsync(`powerprint.0.devices.${id}`)).common.name, 'Kettle');
                assert.equal(await value(`devices.${id}.on`), false);
                const before = await value(`devices.${id}.runsToday`);

                power = 2200;
                await until('the device is on', () => value(`devices.${id}.on`));
                assert.ok(Math.abs((await value(`devices.${id}.power`)) - 2000) < 60);
                await wait(8000);
                power = 200;
                await until('the device is off', async () => !(await value(`devices.${id}.on`)));
                await until('the run is counted', async () => (await value(`devices.${id}.runsToday`)) === before + 1);
                assert.ok((await value(`devices.${id}.lastEnergy`)) > 3);
                const energy = await send('getEnergy', { source: id, period: 'day' });
                assert.equal(energy.unit, 'kWh');
                assert.ok(energy.quantity > 0);

                await send('deleteDevice', { id });
                assert.equal(await harness.objects.getObjectAsync(`powerprint.0.devices.${id}.on`), null);

                // The runs are unknown again, so one of them can get a name
                const { runs } = await send('getRuns');
                assert.equal(runs[0].deviceId, undefined);
                const icon = 'data:image/svg+xml;base64,PHN2Zy8+';
                assert.equal((await send('correctRun', { id: runs[0].id, name: ' ' })).reason, 'NAME_MISSING');
                const { deviceId } = await send('correctRun', { id: runs[0].id, name: 'Coffee maker', icon });
                assert.equal(deviceId, 'coffee_maker');
                const object = await harness.objects.getObjectAsync(`powerprint.0.devices.${deviceId}`);
                assert.equal(object.common.name, 'Coffee maker');
                assert.equal(object.common.icon, icon);
                assert.equal((await send('getOverview')).devices[0].icon, icon);
                assert.equal(await value(`devices.${deviceId}.runsToday`), 1);
                await send('deleteDevice', { id: deviceId });
            });

            it('stops without errors', async function () {
                this.timeout(20000);
                await harness.stopAdapter();
                assert.deepEqual(harness.getLogs('error'), []);
            });
        });
    },
});
