import React, { useEffect, useRef, useState } from 'react';
import {
    Alert,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    LinearProgress,
    List,
    ListItem,
    ListItemIcon,
    ListItemText,
    TextField,
    Typography,
} from '@mui/material';
import { CheckCircle, RadioButtonUnchecked, WarningAmber } from '@mui/icons-material';
import { I18n } from '@iobroker/gui-components';
import type { Overview, Recording, Send } from '../types';

const MAX_DAYS = 60;

const STATE_ICONS = {
    on: <CheckCircle color="success" />,
    coarse: <WarningAmber color="warning" />,
    off: <RadioButtonUnchecked color="disabled" />,
};

/** Shows which meters are recorded and switches on the recording of the others */
function RecordingState(props: {
    recording: Recording;
    disabled: boolean;
    onEnable: (ids: string[]) => void;
}): React.JSX.Element {
    const { instance, alive, alternative, meters } = props.recording;
    const missing = meters.filter(meter => meter.recorded !== 'on');
    const houseMissing = missing.some(meter => !meter.metered);
    return (
        <>
            {instance ? (
                <div>
                    <Typography variant="subtitle2">{I18n.t('record_by', instance)}</Typography>
                    <List dense>
                        {meters.map(meter => (
                            <ListItem
                                key={meter.id}
                                disableGutters
                                sx={{ py: 0 }}
                            >
                                <ListItemIcon sx={{ minWidth: 36 }}>{STATE_ICONS[meter.recorded]}</ListItemIcon>
                                <ListItemText
                                    primary={meter.name}
                                    title={meter.id}
                                    sx={{ my: 0.25 }}
                                />
                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                    sx={{ pl: 2, textAlign: 'right' }}
                                >
                                    {`${I18n.t(meter.metered ? 'record_metered' : 'record_house')}: ${I18n.t(`record_${meter.recorded}`)}`}
                                </Typography>
                            </ListItem>
                        ))}
                    </List>
                </div>
            ) : (
                <Alert severity="warning">{I18n.t('error_NO_HISTORY')}</Alert>
            )}
            {instance && !alive ? <Alert severity="warning">{I18n.t('error_NOT_CONNECTED')}</Alert> : null}
            {alternative ? <Alert severity="info">{I18n.t('record_alternative', alternative)}</Alert> : null}
            {instance && alive && missing.length ? (
                <Alert severity="warning">
                    {I18n.t(houseMissing ? 'record_house_missing' : 'record_metered_missing')}
                    <br />
                    <Button
                        color="inherit"
                        variant="outlined"
                        size="small"
                        sx={{ mt: 1 }}
                        disabled={props.disabled}
                        onClick={() => props.onEnable(missing.map(({ id }) => id))}
                    >
                        {I18n.t('record_enable', missing.length)}
                    </Button>
                </Alert>
            ) : null}
        </>
    );
}

/** Searches for consumers in the recorded data of a history instance */
export default function HistoryDialog(props: {
    history: Overview['history'];
    send: Send;
    onClose: () => void;
}): React.JSX.Element {
    const { history } = props;
    const [days, setDays] = useState('14');
    const [started, setStarted] = useState(false);
    const [recording, setRecording] = useState<Recording | null>(null);
    const [enabling, setEnabling] = useState(false);
    const [enabled, setEnabled] = useState(false);
    const send = useRef(props.send);
    const number = Number(days);
    const valid = Number.isInteger(number) && number >= 1 && number <= MAX_DAYS;
    const ready = !!recording?.alive && recording.meters.every(({ metered, recorded }) => metered || recorded === 'on');

    useEffect(() => {
        let closed = false;
        void send.current<Recording>('getRecording').then(answer => !closed && setRecording(answer));
        return () => {
            closed = true;
        };
    }, []);

    const onEnable = async (ids: string[]): Promise<void> => {
        setEnabling(true);
        const answer = await props.send<Recording>('enableRecording', { ids });
        setEnabling(false);
        if (answer) {
            setRecording(answer);
            setEnabled(true);
        }
    };

    return (
        <Dialog
            open
            fullWidth
            maxWidth="sm"
            onClose={props.onClose}
        >
            <DialogTitle>{I18n.t('history_title')}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <DialogContentText>{I18n.t('history_text')}</DialogContentText>
                {recording ? (
                    <RecordingState
                        recording={recording}
                        disabled={enabling || history.running}
                        onEnable={ids => void onEnable(ids)}
                    />
                ) : null}
                {enabled ? <Alert severity="success">{I18n.t('record_enabled')}</Alert> : null}
                <TextField
                    type="number"
                    variant="standard"
                    label={I18n.t('history_days')}
                    value={days}
                    error={!valid}
                    disabled={history.running}
                    onChange={e => setDays(e.target.value)}
                    slotProps={{ htmlInput: { min: 1, max: MAX_DAYS } }}
                />
                {history.running ? (
                    <LinearProgress
                        variant="determinate"
                        aria-label={I18n.t('history_title')}
                        value={history.progress * 100}
                    />
                ) : null}
                {started && !history.running && history.added !== undefined ? (
                    <Alert severity="success">{I18n.t('history_done', history.added)}</Alert>
                ) : null}
                {started && !history.running && history.empty?.length ? (
                    <Alert severity="warning">{I18n.t('history_empty', history.empty.join(', '))}</Alert>
                ) : null}
                {started && !history.running && history.error ? <Alert severity="error">{history.error}</Alert> : null}
            </DialogContent>
            <DialogActions>
                {history.running ? (
                    <Button
                        variant="contained"
                        onClick={() => void props.send('cancelHistory')}
                    >
                        {I18n.t('stop')}
                    </Button>
                ) : (
                    <Button
                        variant="contained"
                        disabled={!valid || !ready || enabling}
                        onClick={async () => setStarted(!!(await props.send('learnHistory', { days: number })))}
                    >
                        {I18n.t('history_start')}
                    </Button>
                )}
                <Button
                    color="grey"
                    variant="contained"
                    onClick={props.onClose}
                >
                    {I18n.t('close')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
