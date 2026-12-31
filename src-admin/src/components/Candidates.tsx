import React, { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Card,
    CardActions,
    CardContent,
    Checkbox,
    Chip,
    LinearProgress,
    Tooltip,
    Typography,
} from '@mui/material';
import { Check, History, School, Undo, VisibilityOff } from '@mui/icons-material';
import { I18n } from '@iobroker/gui-components';
import { channelName, formatDuration, formatEnergy, formatNumber, formatPower, formatTime } from '../format';
import type { Candidate, Overview, Send } from '../types';
import { IconBadge, KindIcon, useIcons } from './DeviceIcons';
import MiniBars from './MiniBars';
import TargetDialog from './TargetDialog';

function CandidateCard(props: {
    icons: ReturnType<typeof useIcons>;
    candidate: Candidate;
    similar?: string;
    selected: boolean;
    onSelect: () => void;
    onConfirm: () => void;
    onIgnore: () => void;
}): React.JSX.Element {
    const { candidate } = props;
    const kinds = candidate.kinds.map(kind => I18n.t(`kind_${kind}`));
    return (
        <Card sx={{ display: 'flex', flexDirection: 'column' }}>
            <CardContent sx={{ flex: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
                    <IconBadge>
                        <KindIcon
                            icons={props.icons}
                            kinds={candidate.kinds}
                            size={30}
                        />
                    </IconBadge>
                    <Box sx={{ flex: 1 }}>
                        <Typography variant="h6">
                            {formatPower(candidate.power)} · {formatDuration(candidate.duration)}
                        </Typography>
                        <Typography color="text.secondary">
                            {kinds.length ? I18n.t('could_be', kinds.join(', ')) : I18n.t('no_guess')}
                        </Typography>
                    </Box>
                    <Tooltip title={I18n.t('select_to_combine')}>
                        <Checkbox
                            checked={props.selected}
                            onChange={props.onSelect}
                            slotProps={{ input: { 'aria-label': I18n.t('select_to_combine') } }}
                        />
                    </Tooltip>
                </Box>
                <Typography
                    variant="body2"
                    sx={{ mt: 1 }}
                >
                    {I18n.t(
                        'candidate_facts',
                        candidate.runs,
                        formatNumber(candidate.perDay),
                        formatEnergy(candidate.energy),
                    )}
                </Typography>
                <Typography variant="body2">
                    {I18n.t('candidate_share', Math.round(candidate.share * 100), formatTime(candidate.last))}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 1 }}>
                    <Typography variant="body2">{I18n.t('quality')}</Typography>
                    <LinearProgress
                        variant="determinate"
                        aria-label={I18n.t('quality')}
                        value={Math.round(candidate.quality * 100)}
                        sx={{ flex: 1, height: 6, borderRadius: 3 }}
                    />
                    <Typography variant="body2">{Math.round(candidate.quality * 100)} %</Typography>
                </Box>
                <MiniBars
                    title={I18n.t('starts_per_hour')}
                    bars={candidate.hours.map((value, hour) => ({ value, text: `${hour}:00: ${value}` }))}
                    from="0:00"
                    to="23:00"
                />
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                    {channelName(candidate.channel) ? (
                        <Chip
                            size="small"
                            label={channelName(candidate.channel)}
                        />
                    ) : null}
                    {props.similar ? (
                        <Chip
                            size="small"
                            color="info"
                            label={I18n.t('similar_to', props.similar)}
                        />
                    ) : null}
                    {candidate.hints.map(hint => (
                        <Tooltip
                            key={hint}
                            title={I18n.t(`hint_${hint}_text`)}
                        >
                            <Chip
                                size="small"
                                variant="outlined"
                                color="warning"
                                label={I18n.t(`hint_${hint}`)}
                            />
                        </Tooltip>
                    ))}
                </Box>
            </CardContent>
            <CardActions>
                <Button
                    startIcon={<Check />}
                    onClick={props.onConfirm}
                >
                    {I18n.t('give_name')}
                </Button>
                <Button
                    color="inherit"
                    startIcon={<VisibilityOff />}
                    onClick={props.onIgnore}
                >
                    {I18n.t('ignore')}
                </Button>
            </CardActions>
        </Card>
    );
}

/** Groups of similar runs that wait for a name */
export default function Candidates(props: {
    overview: Overview;
    send: Send;
    onTeach: () => void;
    onHistory: () => void;
}): React.JSX.Element {
    const { candidates, devices, ignored, status } = props.overview;
    const icons = useIcons();
    const [selected, setSelected] = useState<string[]>([]);
    const [confirm, setConfirm] = useState<Candidate[] | null>(null);
    const present = selected.filter(id => candidates.some(c => c.id === id));

    return (
        <Box>
            {candidates.length ? (
                <Typography sx={{ mb: 2 }}>{I18n.t('candidates_info')}</Typography>
            ) : (
                <Alert
                    severity="info"
                    sx={{ mb: 2 }}
                    action={
                        <>
                            <Button
                                color="inherit"
                                startIcon={<History />}
                                onClick={props.onHistory}
                            >
                                {I18n.t('learn_history')}
                            </Button>
                            <Button
                                color="inherit"
                                startIcon={<School />}
                                onClick={props.onTeach}
                            >
                                {I18n.t('teach')}
                            </Button>
                        </>
                    }
                >
                    {I18n.t('no_candidates', status.unknownRuns, status.minRuns)}
                </Alert>
            )}
            {present.length > 1 ? (
                <Button
                    variant="contained"
                    sx={{ mb: 2 }}
                    startIcon={<Check />}
                    onClick={() => setConfirm(candidates.filter(c => present.includes(c.id)))}
                >
                    {I18n.t('combine', present.length)}
                </Button>
            ) : null}
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
                {candidates.map(candidate => (
                    <CandidateCard
                        key={candidate.id}
                        icons={icons}
                        candidate={candidate}
                        similar={devices.find(d => d.id === candidate.similarTo)?.name}
                        selected={present.includes(candidate.id)}
                        onSelect={() =>
                            setSelected(
                                present.includes(candidate.id)
                                    ? present.filter(id => id !== candidate.id)
                                    : [...present, candidate.id],
                            )
                        }
                        onConfirm={() => setConfirm([candidate])}
                        onIgnore={() => void props.send('ignoreCandidate', { id: candidate.id })}
                    />
                ))}
            </Box>
            {ignored.length ? (
                <Box sx={{ mt: 3 }}>
                    <Typography variant="subtitle1">{I18n.t('ignored')}</Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                        {ignored.map(entry => (
                            <Tooltip
                                key={entry.id}
                                title={I18n.t('show_again')}
                            >
                                <Chip
                                    label={`${formatPower(entry.power)} · ${formatDuration(entry.duration)}`}
                                    deleteIcon={<Undo />}
                                    onDelete={() => void props.send('restoreIgnored', { id: entry.id })}
                                />
                            </Tooltip>
                        ))}
                    </Box>
                </Box>
            ) : null}
            {confirm ? (
                <TargetDialog
                    askPast
                    title={I18n.t('confirm_title')}
                    text={I18n.t(
                        'confirm_text',
                        confirm.map(c => `${formatPower(c.power)} · ${formatDuration(c.duration)}`).join(', '),
                    )}
                    action={I18n.t('apply')}
                    devices={devices}
                    names={[...new Set(confirm.flatMap(c => c.kinds))].map(kind => I18n.t(`kind_${kind}`))}
                    onClose={() => setConfirm(null)}
                    onDone={(target, includePast) => {
                        const ids = confirm.map(c => c.id);
                        setConfirm(null);
                        setSelected([]);
                        void props.send('confirmCandidates', { ids, includePast, ...target });
                    }}
                />
            ) : null}
        </Box>
    );
}
