import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { emptyModel } from './engine';
import type { Model } from './types';

const FILE = 'model.json';

/** Stores the model in the data directory of the instance */
export class Storage {
    private queue: Promise<void> = Promise.resolve();

    /**
     * @param dir Data directory of the instance
     */
    constructor(private readonly dir: string) {}

    /**
     * Reads the model
     *
     * @returns The model, an empty one if nothing was stored yet
     */
    async load(): Promise<Model> {
        let text: string;
        try {
            text = await readFile(join(this.dir, FILE), 'utf8');
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
                return emptyModel();
            }
            throw e;
        }
        const model = JSON.parse(text) as Model;
        if (model.version !== 1) {
            throw new Error(`${FILE} was written by a newer version of the adapter`);
        }
        return { ...emptyModel(), ...model };
    }

    /**
     * Keeps a file that cannot be read, so that it can be repaired
     *
     * @returns The new name of the file
     */
    async quarantine(): Promise<string> {
        const target = join(this.dir, `model.broken-${Date.now()}.json`);
        await rename(join(this.dir, FILE), target);
        return target;
    }

    /**
     * Writes the model. A crash while writing does not damage the old file
     *
     * @param model The model
     */
    save(model: Model): Promise<void> {
        const text = JSON.stringify(model);
        const write = async (): Promise<void> => {
            await mkdir(this.dir, { recursive: true });
            const temporary = join(this.dir, `${FILE}.tmp`);
            await writeFile(temporary, text, 'utf8');
            await rename(temporary, join(this.dir, FILE));
        };
        this.queue = this.queue.catch(() => undefined).then(write);
        return this.queue;
    }
}
