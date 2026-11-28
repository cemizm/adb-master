import { randomUUID } from 'crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises';
import { isIP } from 'net';
import path from 'path';
import { z } from 'zod';
import { config } from '../config';
import { Device } from '../types';

const targetSchema = z.object({
  hardwareSerial: z.string().min(1).max(128),
  host: z.string().refine((host) => isIP(host) === 4),
  port: z.number().int().min(1).max(65535),
  enabled: z.boolean(),
});
export type WirelessTarget = z.infer<typeof targetSchema>;

export function wirelessAddress(address: string): { host: string; port: number } | undefined {
  const match = /^(\d+\.\d+\.\d+\.\d+):(\d+)$/.exec(address);
  if (!match || isIP(match[1]) !== 4) return undefined;
  const port = Number(match[2]);
  return port > 0 && port <= 65535 ? { host: match[1], port } : undefined;
}

/** Remember verified device identities, separately from their changing transport addresses. */
export class WirelessDevices {
  private loaded?: Promise<WirelessTarget[]>;
  private writes = Promise.resolve();

  constructor(private file = config.wirelessDevicesPath) {}

  private load(): Promise<WirelessTarget[]> {
    this.loaded ??= readFile(this.file, 'utf8')
      .then((text) => z.array(targetSchema).parse(JSON.parse(text)))
      .catch((error: NodeJS.ErrnoException) => {
        this.loaded = undefined;
        if (error.code === 'ENOENT') return [];
        throw error;
      });
    return this.loaded;
  }

  async list(): Promise<WirelessTarget[]> {
    await this.writes;
    return (await this.load()).map((target) => ({ ...target }));
  }

  private update(change: (targets: WirelessTarget[]) => void): Promise<void> {
    const write = this.writes.then(async () => {
      const before = await this.load();
      const targets = before.map((target) => ({ ...target }));
      change(targets);
      if (JSON.stringify(before) === JSON.stringify(targets)) return;
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(targets, null, 2)}\n`, { mode: 0o600 });
        await rename(temporary, this.file);
        this.loaded = Promise.resolve(targets);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    return write;
  }

  remember(devices: Device[]): Promise<void> {
    return this.update((targets) => {
      for (const device of devices) {
        const address = wirelessAddress(device.serial);
        if (device.state !== 'device' || !device.hardwareSerial || !address) continue;
        const target = targets.find((entry) => entry.hardwareSerial === device.hardwareSerial);
        if (target) Object.assign(target, address);
        else targets.push({ hardwareSerial: device.hardwareSerial, ...address, enabled: true });
      }
    });
  }

  setEnabled(address: string, enabled: boolean): Promise<void> {
    return this.update((targets) => {
      const target = targets.find((entry) => `${entry.host}:${entry.port}` === address || (enabled && entry.host === wirelessAddress(address)?.host));
      if (target) target.enabled = enabled;
    });
  }
}

export const wirelessDevices = new WirelessDevices();
