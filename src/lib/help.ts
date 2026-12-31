/**
 * The answer of the message "help": what the instance answers, written for AI agents and script authors.
 * Keep it in sync with onMessage in main.ts.
 */

/** Every command the instance answers; write = the command changes something */
export const COMMANDS: { command: string; write: boolean; standard?: string }[] = [
    { command: 'help', write: false },
    { command: 'getHealth', write: false },
    { command: 'getStateUsages', write: false },
    { command: 'getOverview', write: false },
    { command: 'getRuns', write: false },
    { command: 'getEnergy', write: false, standard: 'energy.getEnergy' },
    { command: 'confirmCandidates', write: true },
    { command: 'ignoreCandidate', write: true },
    { command: 'restoreIgnored', write: true },
    { command: 'renameDevice', write: true },
    { command: 'deleteDevice', write: true },
    { command: 'mergeDevices', write: true },
    { command: 'correctRun', write: true },
    { command: 'startTeaching', write: true },
    { command: 'stopTeaching', write: true },
    { command: 'cancelTeaching', write: true },
    { command: 'teachRuns', write: true },
    { command: 'getRecording', write: false },
    { command: 'enableRecording', write: true },
    { command: 'learnHistory', write: true },
    { command: 'cancelHistory', write: true },
];

/** Description of the commands and states */
export const HELP = `ioBroker.powerprint: recognizes single consumers (fridge, kettle, heat pump ...) in the total power of
the house by their typical power and duration, and estimates their energy. Everything is calculated locally.
A "run" is the time from switching on to switching off. A "candidate" is a group of similar runs that nobody has named
yet. A "device" is a confirmed candidate. All values of devices are estimates, not measurements: say so to the user.

Commands (sendTo powerprint.0). Failure: {error: "<text>", reason: "<CODE>"}. Times in ms, power in W, energy in Wh,
durations in s, if nothing else is given:
- getOverview {}: {status, devices, candidates, ignored, teaching, history}. The candidates have id, power, duration,
  runs, perDay, share (of the unknown energy, 0-1), quality (0-1), kinds (guesses, e.g. "fridge") and hints.
- getRuns {deviceId?, limit?}: {runs: [{id, start, end, power, energy, deviceId?, confidence?}]}, the newest first.
  limit: 1-1000, default 100.
- getEnergy {source, period, previous?}: energy of a device in kWh: {quantity, unit}. source = ID of the device;
  period = day, week, month, quarter or year (the present one, previous: true = the one before).
- confirmCandidates {ids, name? | deviceId?, includePast?}: makes a new device with this name out of the candidates, or
  adds them to a device. includePast: true counts the runs so far too. Answer: {deviceId}.
- ignoreCandidate {id}: hides a candidate; restoreIgnored {id}: shows it again.
- renameDevice {id, name, icon?}; deleteDevice {id}: deletes the device with its states, its runs are unknown again;
  mergeDevices {sourceId, targetId}: moves everything of the source into the target and deletes the source.
- correctRun {id, deviceId}: assigns a run to another device, deviceId null = to none. correctRun {id, name, icon?,
  includePast?}: makes a new device out of this run, similar unknown runs are assigned to it too. Answer: {deviceId}.
- icon in confirmCandidates, correctRun, renameDevice, startTeaching and teachRuns: picture of the device as data URL
  (data:image/...), up to 100000 characters.
- startTeaching {name | deviceId}: records from now on. The user switches only this consumer on and off again. Then
  stopTeaching {}: evaluates, the result is in "teaching" of getOverview after some seconds: state "done", "none" (no
  run found) or "ambiguous" (choose one of groups with teachRuns {runIds, name | deviceId}). cancelTeaching {}.
- getRecording {}: which meters the history instance records: {instance, alive, alternative?, meters: [{id, name,
  metered, recorded}]}. metered = consumer with its own meter, else a part of the power of the house. recorded: "on",
  "off" or "coarse" (recorder thins out the values, so nothing can be learned from them). alternative: another instance
  that records the power of the house; the instance is selected in the settings.
- enableRecording {ids}: the history instance records every change of these meters from now on. It changes the settings of these states
  and needs disk space: only on the request of the user. Answer like getRecording.
- learnHistory {days}: reads the recorded values of the meters (1-60 days) and searches for runs; the progress is in
  "history" of getOverview, "empty" there = names of meters without values in the period. All meters of the house must be
  recorded. A consumer with its own meter that is not recorded counts as 0 W and can appear as a candidate.
  cancelHistory {} stops it.
- getHealth, getStateUsages: for admin.

States (powerprint.0.*):
- devices.<id>.on, .power (W), .energyToday, .energyTotal (kWh), .runsToday, .lastStart, .lastDuration (s),
  .lastEnergy (Wh), .confidence (%). The energy is counted when a run has ended.
- summary.power (whole house), .metered, .recognized, .baseload (always on), .unexplained, all in W.
- learning.candidates: number of the candidates. teaching.name, teaching.active, teaching.result: teaching with states:
  write the name, then active true, switch the consumer on and off, then active false.

deleteDevice, mergeDevices and correctRun change counted energy: only on the explicit request of the user.`;
