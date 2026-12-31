import type React from 'react';
import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import { Alert, Box, Tab, Tabs } from '@mui/material';
import {
    GenericApp,
    I18n,
    Loader,
    type GenericAppProps,
    type GenericAppSettings,
    type GenericAppState,
} from '@iobroker/gui-components';

import Candidates from './components/Candidates';
import Devices from './components/Devices';
import HistoryDialog from './components/HistoryDialog';
import OverviewPage from './components/OverviewPage';
import Runs from './components/Runs';
import TeachDialog from './components/TeachDialog';
import type { Overview, Send } from './types';
import en from './i18n/en.json';
import de from './i18n/de.json';
import ru from './i18n/ru.json';
import pt from './i18n/pt.json';
import nl from './i18n/nl.json';
import fr from './i18n/fr.json';
import it from './i18n/it.json';
import es from './i18n/es.json';
import pl from './i18n/pl.json';
import uk from './i18n/uk.json';
import zhCn from './i18n/zh-cn.json';

const REFRESH_MS = 5000;
const PAGES = ['overview', 'devices', 'candidates', 'runs'] as const;

interface TabAppState extends GenericAppState {
    page: (typeof PAGES)[number];
    overview: Overview | null;
    running: boolean;
    dialog: 'teach' | 'history' | null;
}

export default class TabApp extends GenericApp<GenericAppProps, TabAppState> {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private closed = false;

    constructor(props: GenericAppProps) {
        const extendedProps: GenericAppSettings = {
            ...props,
            // The tab has no configuration to save, so the save and close buttons are not shown
            bottomButtons: false,
            translations: { en, de, ru, pt, nl, fr, it, es, pl, uk, 'zh-cn': zhCn },
            // The development server (npm run start) runs on port 3000, the admin on port 8081
            ...(window.location.port === '3000' ? { socket: { port: 8081 } } : {}),
        };
        super(props, extendedProps);
        this.state = { ...this.state, page: 'overview', overview: null, running: true, dialog: null };
    }

    onConnectionReady(): void {
        void this.refresh();
    }

    componentWillUnmount(): void {
        this.closed = true;
        clearTimeout(this.timer);
        super.componentWillUnmount();
    }

    /** Reads the data again and again, but only while the instance is running and the page is visible */
    private async refresh(): Promise<void> {
        clearTimeout(this.timer);
        try {
            const alive = await this.socket.getState(`${this.instanceId}.alive`);
            if (!alive?.val) {
                this.setState({ running: false });
            } else if (!document.hidden) {
                const overview = await this.ask<Overview>('getOverview');
                this.setState({ running: true, overview });
            }
        } catch (e) {
            console.error(`Cannot read the data: ${String(e)}`);
        }
        clearTimeout(this.timer);
        if (!this.closed) {
            this.timer = setTimeout(() => void this.refresh(), REFRESH_MS);
        }
    }

    private async ask<T>(command: string, message: object = {}): Promise<T> {
        const answer: T & { error?: string; reason?: string } = await this.socket.sendTo(
            `${this.adapterName}.${this.instance}`,
            command,
            message,
        );
        if (answer?.error) {
            const key = `error_${answer.reason}`;
            const translated = I18n.t(key);
            throw new Error(translated === key ? answer.error : translated);
        }
        return answer;
    }

    private readonly send: Send = async <T,>(command: string, message?: object): Promise<T | null> => {
        try {
            const answer = await this.ask<T>(command, message);
            if (!command.startsWith('get')) {
                await this.refresh();
            }
            return answer;
        } catch (e) {
            this.showError((e as Error).message);
            return null;
        }
    };

    private renderPage(overview: Overview): React.JSX.Element {
        const onTeach = (): void => this.setState({ dialog: 'teach' });
        const onHistory = (): void => this.setState({ dialog: 'history' });
        switch (this.state.page) {
            case 'devices':
                return (
                    <Devices
                        devices={overview.devices}
                        send={this.send}
                    />
                );
            case 'candidates':
                return (
                    <Candidates
                        overview={overview}
                        send={this.send}
                        onTeach={onTeach}
                        onHistory={onHistory}
                    />
                );
            case 'runs':
                return (
                    <Runs
                        overview={overview}
                        send={this.send}
                    />
                );
            default:
                return (
                    <OverviewPage
                        overview={overview}
                        onTeach={onTeach}
                        onHistory={onHistory}
                        onCandidates={() => this.setState({ page: 'candidates' })}
                    />
                );
        }
    }

    render(): React.JSX.Element {
        const { overview, running, dialog, page } = this.state;
        const waiting = !this.state.loaded || (running && !overview);
        return (
            <StyledEngineProvider injectFirst>
                <ThemeProvider theme={this.state.theme}>
                    {waiting ? (
                        <Loader themeType={this.state.themeType} />
                    ) : (
                        <Box
                            className="App"
                            sx={{
                                bgcolor: 'background.default',
                                color: 'text.primary',
                                height: '100vh',
                                display: 'flex',
                                flexDirection: 'column',
                            }}
                        >
                            <Tabs
                                value={page}
                                variant="scrollable"
                                onChange={(_event, value: TabAppState['page']) => this.setState({ page: value })}
                            >
                                {PAGES.map(name => (
                                    <Tab
                                        key={name}
                                        value={name}
                                        label={
                                            name === 'candidates' && overview?.candidates.length
                                                ? `${I18n.t(name)} (${overview.candidates.length})`
                                                : I18n.t(name)
                                        }
                                    />
                                ))}
                            </Tabs>
                            <Box sx={{ flex: 1, overflow: 'auto', p: 2 }}>
                                {!running ? (
                                    <Alert
                                        severity="warning"
                                        sx={{ mb: 2 }}
                                    >
                                        {I18n.t('not_running')}
                                    </Alert>
                                ) : null}
                                {overview ? this.renderPage(overview) : null}
                            </Box>
                            {overview && dialog === 'teach' ? (
                                <TeachDialog
                                    overview={overview}
                                    send={this.send}
                                    onClose={() => this.setState({ dialog: null })}
                                />
                            ) : null}
                            {overview && dialog === 'history' ? (
                                <HistoryDialog
                                    history={overview.history}
                                    send={this.send}
                                    onClose={() => this.setState({ dialog: null })}
                                />
                            ) : null}
                            {/* renders the error, toast and alert dialogs */}
                            {this.renderHelperDialogs()}
                        </Box>
                    )}
                </ThemeProvider>
            </StyledEngineProvider>
        );
    }
}
