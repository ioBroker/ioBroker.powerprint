import type React from 'react';
import { Alert, Box, Button, Card, CardContent, Typography } from '@mui/material';
import { Bolt, Devices as DevicesIcon, HelpOutlined, History, School, Visibility } from '@mui/icons-material';
import { I18n, StatCard } from '@iobroker/gui-components';
import { formatDuration, formatEnergy, formatPower } from '../format';
import type { Overview } from '../types';
import { DeviceLabel, useIcons } from './DeviceIcons';
import PowerChart from './PowerChart';

/** State of the recognition, the power of the last hours and what is on now */
export default function OverviewPage(props: {
    overview: Overview;
    onTeach: () => void;
    onHistory: () => void;
    onCandidates: () => void;
}): React.JSX.Element {
    const { status, devices, candidates, trace } = props.overview;
    const icons = useIcons();
    const last = trace[trace.length - 1];
    const active = devices.filter(device => device.on);
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {!status.configured ? <Alert severity="warning">{I18n.t('not_configured')}</Alert> : null}
            {status.configured && !status.alive ? <Alert severity="warning">{I18n.t('no_values')}</Alert> : null}
            {status.updateInterval > 45_000 ? (
                <Alert severity="warning">{I18n.t('slow_meter', formatDuration(status.updateInterval / 1000))}</Alert>
            ) : null}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                <StatCard
                    title={I18n.t('whole_house')}
                    value={last ? formatPower(last.total) : '--'}
                    color="#257de0"
                    icon={<Bolt />}
                />
                <StatCard
                    title={I18n.t('recognized')}
                    value={last ? formatPower(last.recognized) : '--'}
                    hint={I18n.t('estimated')}
                    color="#e76624"
                    icon={<Visibility />}
                />
                <StatCard
                    title={I18n.t('devices')}
                    value={`${devices.length}`}
                    hint={I18n.t('energy_today', formatEnergy(devices.reduce((s, d) => s + d.energyToday, 0) * 1000))}
                    color="#0aac23"
                    icon={<DevicesIcon />}
                />
                <StatCard
                    title={I18n.t('candidates')}
                    value={`${candidates.length}`}
                    hint={I18n.t('unknown_runs', status.unknownRuns)}
                    color="#6a4ce2"
                    icon={<HelpOutlined />}
                    onClick={props.onCandidates}
                />
            </Box>
            <Card>
                <CardContent>
                    <Typography
                        variant="h6"
                        sx={{ mb: 1 }}
                    >
                        {I18n.t('chart_title')}
                    </Typography>
                    <PowerChart trace={trace} />
                </CardContent>
            </Card>
            <Card>
                <CardContent>
                    <Typography variant="h6">{I18n.t('on_now')}</Typography>
                    {active.length ? (
                        active.map(device => (
                            <Box
                                key={device.id}
                                sx={{ display: 'flex', justifyContent: 'space-between', py: 0.5 }}
                            >
                                <Typography component="span">
                                    <DeviceLabel
                                        icons={icons}
                                        name={device.name}
                                        icon={device.icon}
                                    />
                                </Typography>
                                <Typography>{formatPower(device.power)}</Typography>
                            </Box>
                        ))
                    ) : (
                        <Typography color="text.secondary">{I18n.t('nothing_on')}</Typography>
                    )}
                </CardContent>
            </Card>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                <Button
                    variant="contained"
                    startIcon={<School />}
                    disabled={!status.configured}
                    onClick={props.onTeach}
                >
                    {I18n.t('teach')}
                </Button>
                <Button
                    variant="outlined"
                    startIcon={<History />}
                    disabled={!status.configured}
                    onClick={props.onHistory}
                >
                    {I18n.t('learn_history')}
                </Button>
            </Box>
        </Box>
    );
}
