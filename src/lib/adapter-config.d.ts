import type { MeteredRow, SourceRow } from './sources';

// Augment the globally declared type ioBroker.AdapterConfig, keep it in sync with "native" in io-package.json
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** States that make up the power of the house */
            sources: SourceRow[];
            /** Consumers that have their own meter */
            metered: MeteredRow[];
            /** Smallest step in W that counts */
            minStep: number;
            /** How long the power must be steady after a step in s */
            settleTime: number;
            /** Allowed difference between the step up and the step down in % */
            tolerance: number;
            /** Shorter runs are ignored, in s */
            minRunTime: number;
            /** Longest possible run in h */
            maxRunTime: number;
            /** Smallest number of runs of a candidate */
            minRuns: number;
            /** How long runs are kept in days */
            retentionDays: number;
            /** Time between two evaluations in s */
            sampleInterval: number;
            /** History instance for learning from recorded data, empty for the default of the system */
            historyInstance: string;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
