import { randomUUID } from 'crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises';
import path from 'path';
import { z } from 'zod';
import { config } from '../config';

/** Instance-wide display names, keyed by the tablet's hardware serial, not its ADB address. */
export class DeviceNames {
  private loaded: Promise<Map<string, string>> | undefined;
  private writes = Promise.resolve();

  constructor(private file = config.deviceNamesPath) {}

  private load(): Promise<Map<string, string>> {
    this.loaded ??= readFile(this.file, 'utf8')
      .then((text) => new Map(Object.entries(z.record(z.string()).parse(JSON.parse(text)))))
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return new Map<string, string>();
        this.loaded = undefined;
        throw error;
      });
    return this.loaded;
  }

  async get(hardwareSerial: string): Promise<string | undefined> {
    return (await this.load()).get(hardwareSerial);
  }

  async set(hardwareSerial: string, name: string): Promise<void> {
    const write = this.writes.then(async () => {
      const names = new Map(await this.load());
      if (name) names.set(hardwareSerial, name);
      else names.delete(hardwareSerial);
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(Object.fromEntries(names), null, 2)}\n`, { mode: 0o600 });
        await rename(temporary, this.file);
        this.loaded = Promise.resolve(names);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    await write;
  }
}
