import React, { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Card,
    CardActions,
    CardContent,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    IconButton,
    MenuItem,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import { CallMerge, Delete, Edit, Power } from '@mui/icons-material';
import { I18n } from '@iobroker/gui-components';
import { channelName, dayKey, formatDuration, formatEnergy, formatPower, formatTime } from '../format';
import type { Device, Send } from '../types';
import { DeviceIcon, DeviceLabel, IconBadge, IconChoice, suggestIcon, useIcons } from './DeviceIcons';
import MiniBars, { type Bar } from './MiniBars';

const DAYS = 14;

function lastDays(device: Device): Bar[] {
    const now = new Date();
    return Array.from({ length: DAYS }, (_, i) => {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - DAYS + 1 + i);
        const value = device.days[dayKey(date)]?.wh ?? 0;
        return { value, text: `${date.toLocaleDateString(I18n.getLanguage())}: ${formatEnergy(value)}` };
    });
}

type Action = { type: 'rename' | 'delete' | 'merge'; device: Device };

function ActionDialog(props: {
    action: Action;
    devices: Device[];
    onClose: () => void;
    send: Send;
}): React.JSX.Element {
    const { type, device } = props.action;
    const others = props.devices.filter(d => d.id !== device.id);
    const [value, setValue] = useState(type === 'rename' ? device.name : (others[0]?.id ?? ''));
    const icons = useIcons();
    const [chosenIcon, setChosenIcon] = useState(device.icon);
    const icon = chosenIcon ?? suggestIcon(icons, [value]);
    const done = (): void => {
        props.onClose();
        if (type === 'rename') {
            void props.send('renameDevice', { id: device.id, name: value, icon });
        } else if (type === 'delete') {
            void props.send('deleteDevice', { id: device.id });
        } else {
            void props.send('mergeDevices', { sourceId: device.id, targetId: value });
        }
    };
    return (
        <Dialog
            open
            fullWidth
            maxWidth="sm"
            onClose={props.onClose}
        >
            <DialogTitle>{I18n.t(`${type}_title`, device.name)}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <DialogContentText>{I18n.t(`${type}_text`)}</DialogContentText>
                {type === 'rename' ? (
                    <TextField
                        autoFocus
                        fullWidth
                        variant="standard"
                        label={I18n.t('name')}
                        value={value}
                        onChange={e => setValue(e.target.value)}
                        onKeyUp={e => e.key === 'Enter' && value.trim() && done()}
                    />
                ) : null}
                {type === 'rename' ? (
                    <IconChoice
                        icons={icons}
                        value={icon}
                        onChange={setChosenIcon}
                    />
                ) : null}
                {type === 'merge' ? (
                    <TextField
                        select
                        fullWidth
                        variant="standard"
                        label={I18n.t('device')}
                        value={value}
                        onChange={e => setValue(e.target.value)}
                    >
                        {others.map(d => (
                            <MenuItem
                                key={d.id}
                                value={d.id}
                            >
                                <DeviceLabel
                                    icons={icons}
                                    name={d.name}
                                    icon={d.icon}
                                />
                            </MenuItem>
                        ))}
                    </TextField>
                ) : null}
            </DialogContent>
            <DialogActions>
                <Button
                    variant="contained"
                    color={type === 'delete' ? 'error' : 'primary'}
                    disabled={type !== 'delete' && !value.trim()}
                    onClick={done}
                >
                    {I18n.t(type === 'delete' ? 'delete' : 'apply')}
                </Button>
                <Button
                    color="grey"
                    variant="contained"
                    onClick={props.onClose}
                >
                    {I18n.t('cancel')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

/** The confirmed devices with their energy */
export default function Devices(props: { devices: Device[]; send: Send }): React.JSX.Element {
    const icons = useIcons();
    const [action, setAction] = useState<Action | null>(null);
    if (!props.devices.length) {
        return <Alert severity="info">{I18n.t('no_devices')}</Alert>;
    }
    return (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
            {props.devices.map(device => (
                <Card
                    key={device.id}
                    sx={{ display: 'flex', flexDirection: 'column' }}
                >
                    <CardContent sx={{ flex: 1 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1 }}>
                            <IconBadge on={device.on}>
                                <DeviceIcon
                                    icons={icons}
                                    name={device.name}
                                    icon={device.icon}
                                    size={30}
                                />
                            </IconBadge>
                            <Typography
                                variant="h6"
                                sx={{ flex: 1, overflowWrap: 'anywhere' }}
                            >
                                {device.name}
                            </Typography>
                            <Chip
                                size="small"
                                icon={<Power />}
                                color={device.on ? 'success' : 'default'}
                                label={device.on ? formatPower(device.power) : I18n.t('off')}
                            />
                        </Box>
                        <Typography variant="body2">
                            {I18n.t('device_today', formatEnergy(device.energyToday * 1000), device.runsToday)}
                        </Typography>
                        <Typography variant="body2">
                            {I18n.t('device_total', formatEnergy(device.totalWh), device.totalRuns)}
                        </Typography>
                        <Typography
                            variant="body2"
                            sx={{ mb: 1 }}
                        >
                            {device.lastStart
                                ? I18n.t(
                                      'device_last',
                                      formatTime(device.lastStart),
                                      formatDuration(device.lastDuration ?? 0),
                                      device.confidence ?? 0,
                                  )
                                : I18n.t('device_never')}
                        </Typography>
                        <MiniBars
                            title={I18n.t('energy_per_day')}
                            bars={lastDays(device)}
                            from={I18n.t('days_ago', DAYS - 1)}
                            to={I18n.t('today')}
                        />
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                            {device.fingerprints.map(f => (
                                <Chip
                                    key={f.id}
                                    size="small"
                                    variant="outlined"
                                    label={[
                                        channelName(f.channel),
                                        formatPower(f.power),
                                        I18n.t('range', formatDuration(f.durationMin), formatDuration(f.durationMax)),
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                />
                            ))}
                        </Box>
                    </CardContent>
                    <CardActions>
                        <Tooltip title={I18n.t('rename')}>
                            <IconButton onClick={() => setAction({ type: 'rename', device })}>
                                <Edit />
                            </IconButton>
                        </Tooltip>
                        {props.devices.length > 1 ? (
                            <Tooltip title={I18n.t('merge')}>
                                <IconButton onClick={() => setAction({ type: 'merge', device })}>
                                    <CallMerge />
                                </IconButton>
                            </Tooltip>
                        ) : null}
                        <Tooltip title={I18n.t('delete')}>
                            <IconButton onClick={() => setAction({ type: 'delete', device })}>
                                <Delete />
                            </IconButton>
                        </Tooltip>
                    </CardActions>
                </Card>
            ))}
            {action ? (
                <ActionDialog
                    action={action}
                    devices={props.devices}
                    send={props.send}
                    onClose={() => setAction(null)}
                />
            ) : null}
        </Box>
    );
}
