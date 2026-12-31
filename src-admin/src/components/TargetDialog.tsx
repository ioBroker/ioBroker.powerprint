import React, { useState } from 'react';
import {
    Autocomplete,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControlLabel,
    MenuItem,
    TextField,
} from '@mui/material';
import { I18n } from '@iobroker/gui-components';
import type { Device, Target } from '../types';
import { DeviceLabel, IconChoice, suggestIcon, useIcons } from './DeviceIcons';

const NEW = '';

/** Asks for the name of a new device or for an existing device */
export default function TargetDialog(props: {
    title: string;
    text?: string;
    action: string;
    devices: Device[];
    /** Suggestions for the name */
    names?: string[];
    /** Preselected device */
    deviceId?: string;
    /** Offer to count the runs so far too */
    askPast?: boolean;
    onClose: () => void;
    onDone: (target: Target, includePast: boolean) => void;
}): React.JSX.Element {
    const [deviceId, setDeviceId] = useState(props.deviceId ?? NEW);
    const [name, setName] = useState(props.names?.[0] ?? '');
    const [past, setPast] = useState(false);
    const icons = useIcons();
    // Until the user selects an icon, it follows the name
    const [chosenIcon, setChosenIcon] = useState<string>();
    const icon = chosenIcon ?? suggestIcon(icons, [name, ...(props.names ?? [])]);
    const valid = deviceId !== NEW || !!name.trim();
    const done = (): void => {
        if (valid) {
            props.onDone(deviceId === NEW ? { name: name.trim(), icon } : { deviceId }, past);
        }
    };

    return (
        <Dialog
            open
            fullWidth
            maxWidth="sm"
            onClose={props.onClose}
        >
            <DialogTitle>{props.title}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {props.text ? <DialogContentText>{props.text}</DialogContentText> : null}
                {props.devices.length ? (
                    <TextField
                        select
                        variant="standard"
                        label={I18n.t('device')}
                        value={deviceId}
                        onChange={e => setDeviceId(e.target.value)}
                        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                    >
                        <MenuItem value={NEW}>{I18n.t('new_device')}</MenuItem>
                        {props.devices.map(device => (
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
                ) : null}
                {deviceId === NEW ? (
                    <Autocomplete
                        freeSolo
                        options={props.names ?? []}
                        filterOptions={options => options}
                        inputValue={name}
                        onInputChange={(_event, value) => setName(value)}
                        renderInput={params => (
                            <TextField
                                {...params}
                                autoFocus
                                variant="standard"
                                label={I18n.t('name')}
                                onKeyUp={e => e.key === 'Enter' && done()}
                            />
                        )}
                    />
                ) : null}
                {deviceId === NEW ? (
                    <IconChoice
                        icons={icons}
                        value={icon}
                        onChange={setChosenIcon}
                    />
                ) : null}
                {props.askPast ? (
                    <FormControlLabel
                        control={
                            <Checkbox
                                checked={past}
                                onChange={e => setPast(e.target.checked)}
                            />
                        }
                        label={I18n.t('include_past')}
                    />
                ) : null}
            </DialogContent>
            <DialogActions>
                <Button
                    variant="contained"
                    disabled={!valid}
                    onClick={done}
                >
                    {props.action}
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
