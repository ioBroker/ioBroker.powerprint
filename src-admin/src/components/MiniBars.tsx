import type React from 'react';
import { Box, Tooltip, Typography, useTheme } from '@mui/material';
import { seriesColors } from './PowerChart';

export interface Bar {
    value: number;
    /** Text of the tooltip */
    text: string;
}

/** Small bar chart with one series, e.g. the starts per hour */
export default function MiniBars(props: {
    bars: Bar[];
    title: string;
    /** Labels below the first and the last bar */
    from: string;
    to: string;
    height?: number;
}): React.JSX.Element {
    const theme = useTheme();
    const height = props.height ?? 48;
    const max = Math.max(...props.bars.map(bar => bar.value)) || 1;
    return (
        <Box
            role="img"
            aria-label={`${props.title}: ${props.bars
                .filter(bar => bar.value)
                .map(bar => bar.text)
                .join(', ')}`}
        >
            <Typography
                variant="caption"
                color="text.secondary"
            >
                {props.title}
            </Typography>
            <Box sx={{ display: 'flex', gap: '2px', height, borderBottom: `1px solid ${theme.palette.divider}` }}>
                {props.bars.map((bar, i) => (
                    <Tooltip
                        key={i}
                        title={bar.text}
                        arrow
                    >
                        <Box sx={{ flex: 1, display: 'flex', alignItems: 'flex-end' }}>
                            <Box
                                sx={{
                                    width: '100%',
                                    height: bar.value ? Math.max(3, (bar.value / max) * height) : 0,
                                    background: seriesColors(theme.palette.mode).total,
                                    borderRadius: '3px 3px 0 0',
                                }}
                            />
                        </Box>
                    </Tooltip>
                ))}
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography
                    variant="caption"
                    color="text.secondary"
                >
                    {props.from}
                </Typography>
                <Typography
                    variant="caption"
                    color="text.secondary"
                >
                    {props.to}
                </Typography>
            </Box>
        </Box>
    );
}
