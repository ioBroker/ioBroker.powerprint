import React, { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Divider,
    MenuItem,
    Paper,
    Select,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TextField,
    Typography,
} from '@mui/material';
import { Add } from '@mui/icons-material';
import { I18n } from '@iobroker/gui-components';
import { channelName, formatDuration, formatEnergy, formatPower, formatTime } from '../format';
import type { Candidate, Overview, Run, Send } from '../types';
import { DeviceLabel, useIcons } from './DeviceIcons';
import TargetDialog from './TargetDialog';

// IDs of devices consist of letters, digits and underscores
const ALL = '*';
const NONE = '-';
const NEW = '+';

/** What the run could be: the guesses for similar candidates */
function guess(run: Run, candidates: Candidate[]): string[] {
    const duration = (run.end - run.start) / 1000;
    const similar = candidates.filter(
        c =>
            c.channel === run.channel &&
            Math.abs(run.power / c.power - 1) < 0.1 &&
            duration > c.durationMin / 2.5 &&
            duration < c.durationMax * 2.5,
    );
    const difference = (c: Candidate): number => Math.abs(Math.log(duration / c.duration));
    similar.sort((a, b) => difference(a) - difference(b));
    return [...new Set(similar.flatMap(c => c.kinds))].map(kind => I18n.t(`kind_${kind}`));
}

/** The last runs, with the possibility to correct their assignment */
export default function Runs(props: { overview: Overview; send: Send }): React.JSX.Element {
    const { candidates, devices, status } = props.overview;
    const { send } = props;
    const [filter, setFilter] = useState(ALL);
    const [runs, setRuns] = useState<Run[]>([]);
    const [naming, setNaming] = useState<Run | null>(null);
    const icons = useIcons();

    // Changes after a correction, to read the runs again
    const [version, setVersion] = useState(0);

    // Read again as soon as there is a new run
    useEffect(() => {
        let current = true;
        void send<{ runs: Run[] }>('getRuns', { limit: 200, deviceId: filter === ALL ? undefined : filter }).then(
            answer => current && answer && setRuns(answer.runs),
        );
        return () => {
            current = false;
        };
    }, [send, filter, status.runs, version]);

    return (
        <Box>
            <Typography sx={{ mb: 2 }}>{I18n.t('runs_info')}</Typography>
            <TextField
                select
                variant="standard"
                label={I18n.t('device')}
                value={filter}
                onChange={e => setFilter(e.target.value)}
                sx={{ minWidth: 220, mb: 2 }}
            >
                <MenuItem value={ALL}>{I18n.t('all')}</MenuItem>
                {devices.map(device => (
                    <MenuItem
                        key={device.id}
                        value={device.id}
                    >
                        <DeviceLabel
                            icons={icons}
                            name={device.name}
                            icon={device.icon}
                        />
                    </MenuItem>
                ))}
            </TextField>
            {runs.length ? (
                <TableContainer component={Paper}>
                    <Table size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell>{I18n.t('start')}</TableCell>
                                <TableCell align="right">{I18n.t('duration')}</TableCell>
                                <TableCell align="right">{I18n.t('power')}</TableCell>
                                <TableCell align="right">{I18n.t('energy')}</TableCell>
                                <TableCell>{I18n.t('device')}</TableCell>
                                <TableCell align="right">{I18n.t('confidence')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {runs.map(run => (
                                <TableRow key={run.id}>
                                    <TableCell>
                                        {formatTime(run.start)} {channelName(run.channel)}
                                    </TableCell>
                                    <TableCell align="right">{formatDuration((run.end - run.start) / 1000)}</TableCell>
                                    <TableCell align="right">{formatPower(run.power)}</TableCell>
                                    <TableCell align="right">{formatEnergy(run.energy)}</TableCell>
                                    <TableCell>
                                        <Select
                                            variant="standard"
                                            value={run.deviceId ?? NONE}
                                            inputProps={{ 'aria-label': I18n.t('device') }}
                                            onChange={async e => {
                                                if (e.target.value === NEW) {
                                                    setNaming(run);
                                                    return;
                                                }
                                                const deviceId = e.target.value === NONE ? null : e.target.value;
                                                await send('correctRun', { id: run.id, deviceId });
                                                setVersion(v => v + 1);
                                            }}
                                        >
                                            <MenuItem value={NONE}>
                                                {I18n.t(run.ignoredId ? 'ignored' : 'unknown')}
                                            </MenuItem>
                                            {devices.map(device => (
                                                <MenuItem
                                                    key={device.id}
                                                    value={device.id}
                                                >
                                                    <DeviceLabel
                                                        icons={icons}
                                                        name={device.name}
                                                        icon={device.icon}
                                                    />
                                                </MenuItem>
                                            ))}
                                            <Divider />
                                            <MenuItem value={NEW}>
                                                <Add sx={{ mr: 1 }} />
                                                {I18n.t('new_device')}
                                            </MenuItem>
                                        </Select>
                                    </TableCell>
                                    <TableCell align="right">
                                        {run.manual
                                            ? I18n.t('by_hand')
                                            : run.confidence === undefined
                                              ? ''
                                              : `${Math.round(run.confidence * 100)} %`}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
            ) : (
                <Alert severity="info">{I18n.t('no_runs')}</Alert>
            )}
            {naming ? (
                <TargetDialog
                    askPast
                    title={I18n.t('confirm_title')}
                    text={I18n.t(
                        'run_text',
                        formatTime(naming.start),
                        formatPower(naming.power),
                        formatDuration((naming.end - naming.start) / 1000),
                    )}
                    action={I18n.t('apply')}
                    devices={[]}
                    names={guess(naming, candidates)}
                    onClose={() => setNaming(null)}
                    onDone={async (target, includePast) => {
                        const { id } = naming;
                        setNaming(null);
                        await send('correctRun', { id, includePast, ...target });
                        setVersion(v => v + 1);
                    }}
                />
            ) : null}
        </Box>
    );
}
