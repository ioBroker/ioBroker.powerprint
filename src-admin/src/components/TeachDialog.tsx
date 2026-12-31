import React, { useState } from 'react';
import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    List,
    ListItemButton,
    ListItemText,
    Typography,
} from '@mui/material';
import { Stop } from '@mui/icons-material';
import { I18n } from '@iobroker/gui-components';
import { formatDuration, formatPower } from '../format';
import type { Overview, Send } from '../types';
import TargetDialog from './TargetDialog';

/** Teaches one consumer by switching it on and off */
export default function TeachDialog(props: { overview: Overview; send: Send; onClose: () => void }): React.JSX.Element {
    const { teaching, devices } = props.overview;
    const [restart, setRestart] = useState(false);
    const close = (): void => {
        props.onClose();
        if (teaching && teaching.state !== 'recording' && teaching.state !== 'evaluating') {
            void props.send('cancelTeaching');
        }
    };

    if (!teaching || restart) {
        return (
            <TargetDialog
                title={I18n.t('teach_title')}
                text={I18n.t('teach_text')}
                action={I18n.t('teach_start')}
                devices={devices}
                onClose={close}
                onDone={target => {
                    setRestart(false);
                    void props.send('startTeaching', target);
                }}
            />
        );
    }

    const name = teaching.name ?? devices.find(d => d.id === teaching.deviceId)?.name ?? '';
    const target = teaching.deviceId ? { deviceId: teaching.deviceId } : { name, icon: teaching.icon };
    return (
        <Dialog
            open
            fullWidth
            maxWidth="sm"
            onClose={close}
        >
            <DialogTitle>{I18n.t('teach_device', name)}</DialogTitle>
            <DialogContent>
                {teaching.state === 'recording' ? <Alert severity="info">{I18n.t('teach_recording')}</Alert> : null}
                {teaching.state === 'evaluating' ? (
                    <Typography sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                        <CircularProgress size={24} />
                        {I18n.t('teach_evaluating')}
                    </Typography>
                ) : null}
                {teaching.state === 'done' ? <Alert severity="success">{I18n.t('teach_done')}</Alert> : null}
                {teaching.state === 'none' ? <Alert severity="warning">{I18n.t('teach_none')}</Alert> : null}
                {teaching.state === 'ambiguous' ? (
                    <>
                        <Alert severity="info">{I18n.t('teach_ambiguous')}</Alert>
                        <List>
                            {teaching.groups?.map(group => (
                                <ListItemButton
                                    key={group.runIds[0]}
                                    onClick={() => void props.send('teachRuns', { runIds: group.runIds, ...target })}
                                >
                                    <ListItemText
                                        primary={`${formatPower(group.power)} · ${formatDuration(group.duration)}`}
                                    />
                                </ListItemButton>
                            ))}
                        </List>
                    </>
                ) : null}
            </DialogContent>
            <DialogActions>
                {teaching.state === 'recording' ? (
                    <Button
                        variant="contained"
                        startIcon={<Stop />}
                        onClick={() => void props.send('stopTeaching')}
                    >
                        {I18n.t('teach_stop')}
                    </Button>
                ) : null}
                {teaching.state === 'none' ? (
                    <Button
                        variant="contained"
                        onClick={() => setRestart(true)}
                    >
                        {I18n.t('teach_again')}
                    </Button>
                ) : null}
                {teaching.state === 'recording' ? (
                    <Button
                        color="grey"
                        variant="contained"
                        onClick={() => {
                            props.onClose();
                            void props.send('cancelTeaching');
                        }}
                    >
                        {I18n.t('cancel')}
                    </Button>
                ) : (
                    <Button
                        color="grey"
                        variant="contained"
                        onClick={close}
                    >
                        {I18n.t('close')}
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    );
}
