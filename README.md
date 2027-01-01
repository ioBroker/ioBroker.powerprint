![Logo](admin/powerprint.png)
# ioBroker.powerprint

[![NPM version](https://img.shields.io/npm/v/iobroker.powerprint.svg)](https://www.npmjs.com/package/iobroker.powerprint)
[![Downloads](https://img.shields.io/npm/dm/iobroker.powerprint.svg)](https://www.npmjs.com/package/iobroker.powerprint)
![Number of Installations](https://iobroker.live/badges/powerprint-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/powerprint-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.powerprint.png?downloads=true)](https://nodei.co/npm/iobroker.powerprint/)

**Tests:** ![Test and Release](https://github.com/ioBroker/ioBroker.powerprint/workflows/Test%20and%20Release/badge.svg)

## powerprint adapter for ioBroker

PowerPrint looks at the total power of your house and recognizes single consumers in it: the fridge, the kettle, the heat pump. Every consumer leaves a typical print in the power curve, the height of the step when it is switched on and the time until it is switched off. PowerPrint learns these prints and estimates how much energy each device needs, without a meter for each device.

Everything is calculated on your ioBroker system. No cloud, no account, no costs.

All values of the recognized devices are **estimates**. They show well where the energy goes, but they do not replace a meter and must not be used for billing.

### What you need

- A state with the power of the house in W or kW, e.g. from a smart meter reader, an energy meter in the distribution box or an inverter.
- The values must come from the adapter of the meter. Values that others write to its state with `ack` = `false` are commands and are ignored. In states in `0_userdata`, `javascript` and `alias` every value counts.
- The meter should deliver a value every 10 seconds or faster. With slower meters, short runs like those of a kettle are missed. If a value comes only every minute or less often, the recognition is hardly possible.

### Configuration

1. **Meters:** select the states that make up the power of the house.
    - If there is a state with the consumption of the house, this one is enough (meaning "Consumption of the house").
    - Otherwise use the power at the grid connection. With solar power or a battery, add these states too. PowerPrint calculates the consumption of the house from them.
    - If your meter delivers the power of each phase, add one row per phase and select the circuit L1, L2 or L3. This makes the recognition more reliable.
2. **Consumers with their own meter:** add devices that already have a smart plug or a meter. Their power is subtracted, so they are not recognized a second time.
3. **Detection:** the default values fit most houses.

### Getting devices recognized

There are three ways, you find all of them on the tab "PowerPrint" in the admin:

- **Wait:** after some days, similar runs appear as candidates. Each candidate shows its power, its duration, the time of day and a guess what it could be. Give it a name, add it to an existing device or ignore it.
- **Learn from recorded data:** if the meter is recorded by history, sql, influxdb or recorder, PowerPrint searches the last days for consumers at once. The dialog shows which meters are recorded and can switch on the recording of the others. PowerPrint never does this by itself. The recording starts at this moment, so learn some days later. The adapter recorder normally stores the power only every few minutes. This is too coarse, but the dialog can change it to every change for the meters.
- **Teach a device:** start the recording, switch the device on and off again, finish.

On the page "Runs" you see every single run with its time. If you know what was switched on at this time, select "New device" and enter its name. Similar unknown runs are assigned to it too. If a run was assigned to the wrong device, select the right one: the energy is moved and the recognition learns from it.

Every device gets an icon that fits to its name. You can choose another one from the icon library of ioBroker. It is also the icon of the device object.

### Limits

- Consumers below the smallest step (default 50 W) are not recognized.
- Devices whose power changes all the time, like computers or inverter heat pumps, can only be recognized partly or not at all.
- Two devices with the same power and a similar duration cannot be told apart.
- A washing machine or a dishwasher consists of several phases. They can appear as several candidates, which you can combine to one device.

### States

| State | Description |
| --- | --- |
| `info.connection` | The main meter delivers values |
| `info.updateInterval` | Typical time between two values of the main meter in s |
| `summary.power` | Power of the whole house |
| `summary.metered` | Power of the consumers with their own meter |
| `summary.recognized` | Estimated power of the recognized devices |
| `summary.baseload` | Power that was always needed during the last 24 hours |
| `summary.unexplained` | The rest |
| `learning.candidates` | Number of the candidates that wait for a name |
| `teaching.name`, `teaching.active`, `teaching.result` | Teaching without the admin: write the name, set `active` to `true`, switch the device on and off, set `active` to `false`. The result is `done`, `none` or `ambiguous` |
| `devices.<id>.on` | The device is on |
| `devices.<id>.power` | Estimated power in W |
| `devices.<id>.energyToday`, `devices.<id>.energyTotal` | Estimated energy in kWh. A run is counted when it has ended |
| `devices.<id>.runsToday` | Number of the runs today |
| `devices.<id>.lastStart`, `devices.<id>.lastDuration`, `devices.<id>.lastEnergy` | The last run |
| `devices.<id>.confidence` | How sure the recognition is in % |

### Messages

Everything on the tab can also be done from a script with `sendTo`. The message `help` returns the description of all commands:

```js
sendTo('powerprint.0', 'help', {}, answer => log(answer.help));
sendTo('powerprint.0', 'getEnergy', { source: 'kettle', period: 'month' }, answer => log(`${answer.quantity} ${answer.unit}`));
```

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### 0.1.0 (2027-01-01)
* (bluefox) initial release

## License
MIT License

Copyright (c) 2026-2027 bluefox <dogafox@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.