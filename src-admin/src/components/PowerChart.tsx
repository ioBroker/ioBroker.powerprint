import React, { useEffect, useRef, useState } from 'react';
import { Box, Paper, Typography, useTheme } from '@mui/material';
import { I18n } from '@iobroker/gui-components';
import { formatClock, formatPower } from '../format';
import type { TracePoint } from '../types';

const HEIGHT = 220;
const PAD = { top: 10, right: 12, bottom: 24, left: 64 };

/** Round value above the highest power, so that the axis has readable numbers */
function niceMax(value: number): number {
    const step = 10 ** Math.floor(Math.log10(Math.max(value, 100)));
    return [1, 2, 2.5, 5, 10].map(factor => factor * step).find(limit => limit >= value) ?? value;
}

/** Colors of the two series, chosen for the light and the dark background */
export function seriesColors(mode: 'light' | 'dark'): { total: string; recognized: string } {
    return mode === 'dark' ? { total: '#338ced', recognized: '#e76624' } : { total: '#257de0', recognized: '#f47230' };
}

function LegendItem(props: { color: string; label: string; value?: string }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ width: 14, height: 3, borderRadius: 1, background: props.color }} />
            <Typography variant="body2">
                {props.label}
                {props.value ? `: ${props.value}` : ''}
            </Typography>
        </Box>
    );
}

/** Power of the house and of the recognized devices during the last two hours */
export default function PowerChart(props: { trace: TracePoint[] }): React.JSX.Element {
    const theme = useTheme();
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(800);
    const [hover, setHover] = useState<TracePoint | null>(null);
    const colors = seriesColors(theme.palette.mode);

    useEffect(() => {
        if (!box.current) {
            return;
        }
        const observer = new ResizeObserver(entries => setWidth(Math.max(280, entries[0].contentRect.width)));
        observer.observe(box.current);
        return () => observer.disconnect();
    }, []);

    const { trace } = props;
    const first = trace[0]?.ts ?? 0;
    const last = trace[trace.length - 1]?.ts ?? 1;
    const max = niceMax(trace.reduce((m, p) => Math.max(m, p.total, p.recognized), 0));
    const x = (ts: number): number =>
        PAD.left + ((ts - first) / Math.max(1, last - first)) * (width - PAD.left - PAD.right);
    const y = (power: number): number => PAD.top + (1 - Math.max(0, power) / max) * (HEIGHT - PAD.top - PAD.bottom);
    // Steps, as the power is constant until the next value
    const path = (key: 'total' | 'recognized'): string =>
        trace
            .map((p, i) => (i ? `H${x(p.ts).toFixed(1)}V${y(p[key]).toFixed(1)}` : `M${x(p.ts)},${y(p[key])}`))
            .join('');

    const onMove = (event: React.PointerEvent<SVGSVGElement>): void => {
        const position = event.clientX - event.currentTarget.getBoundingClientRect().left;
        setHover(trace.reduce((a, b) => (Math.abs(x(b.ts) - position) < Math.abs(x(a.ts) - position) ? b : a)));
    };

    const shown = hover ?? trace[trace.length - 1];
    return (
        <Box ref={box}>
            <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', mb: 1 }}>
                <LegendItem
                    color={colors.total}
                    label={I18n.t('whole_house')}
                    value={shown && formatPower(shown.total)}
                />
                <LegendItem
                    color={colors.recognized}
                    label={I18n.t('recognized')}
                    value={shown && formatPower(shown.recognized)}
                />
            </Box>
            {trace.length < 3 ? (
                <Typography color="text.secondary">{I18n.t('chart_waiting')}</Typography>
            ) : (
                <Box sx={{ position: 'relative' }}>
                    <svg
                        width={width}
                        height={HEIGHT}
                        role="img"
                        aria-label={I18n.t('chart_title')}
                        style={{ display: 'block', touchAction: 'pan-y' }}
                        onPointerMove={onMove}
                        onPointerLeave={() => setHover(null)}
                    >
                        {[0, 0.5, 1].map(part => (
                            <g key={part}>
                                <line
                                    x1={PAD.left}
                                    x2={width - PAD.right}
                                    y1={y(max * part)}
                                    y2={y(max * part)}
                                    stroke={theme.palette.divider}
                                />
                                <text
                                    x={PAD.left - 8}
                                    y={y(max * part) + 4}
                                    textAnchor="end"
                                    fontSize={12}
                                    fill={theme.palette.text.secondary}
                                >
                                    {formatPower(max * part)}
                                </text>
                            </g>
                        ))}
                        {[first, (first + last) / 2, last].map((ts, i) => (
                            <text
                                key={i}
                                x={x(ts)}
                                y={HEIGHT - 6}
                                textAnchor={(['start', 'middle', 'end'] as const)[i]}
                                fontSize={12}
                                fill={theme.palette.text.secondary}
                            >
                                {formatClock(ts)}
                            </text>
                        ))}
                        <path
                            d={path('total')}
                            fill="none"
                            stroke={colors.total}
                            strokeWidth={2}
                            strokeLinejoin="round"
                        />
                        <path
                            d={path('recognized')}
                            fill="none"
                            stroke={colors.recognized}
                            strokeWidth={2}
                            strokeLinejoin="round"
                        />
                        {hover ? (
                            <line
                                x1={x(hover.ts)}
                                x2={x(hover.ts)}
                                y1={PAD.top}
                                y2={HEIGHT - PAD.bottom}
                                stroke={theme.palette.text.secondary}
                            />
                        ) : null}
                    </svg>
                    {hover ? (
                        <Paper
                            elevation={4}
                            sx={{
                                position: 'absolute',
                                top: PAD.top,
                                left: x(hover.ts) > width / 2 ? undefined : x(hover.ts) + 10,
                                right: x(hover.ts) > width / 2 ? width - x(hover.ts) + 10 : undefined,
                                p: 1,
                                pointerEvents: 'none',
                            }}
                        >
                            <Typography variant="caption">{formatClock(hover.ts)}</Typography>
                            <LegendItem
                                color={colors.total}
                                label={I18n.t('whole_house')}
                                value={formatPower(hover.total)}
                            />
                            <LegendItem
                                color={colors.recognized}
                                label={I18n.t('recognized')}
                                value={formatPower(hover.recognized)}
                            />
                        </Paper>
                    ) : null}
                </Box>
            )}
        </Box>
    );
}
