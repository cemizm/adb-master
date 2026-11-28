import { Device } from '../types';
import { adbService } from './adb.service';
import { deviceService } from './device.service';
import { discoverWirelessPort } from './wireless-discovery';
import { WirelessDevices, wirelessDevices } from './wireless-devices';
import { logger } from '../utils/logger';

interface ReconnectBackend {
  devices(): Promise<Device[]>;
  connect(address: string): Promise<boolean>;
  identity(address: string): Promise<string>;
  disconnect(address: string): Promise<void>;
}

const backend: ReconnectBackend = {
  devices: () => deviceService.getDevices(),
  connect: async (address) => {
    const result = await adbService.execute(['connect', address], 8000);
    return result.exitCode === 0 && /connected to/.test(result.stdout);
  },
  identity: async (address) => {
    const result = await adbService.executeForDevice(address, ['shell', 'getprop', 'ro.serialno'], 5000);
    return result.exitCode === 0 ? result.stdout.trim() : '';
  },
  disconnect: async (address) => { await adbService.execute(['disconnect', address], 5000); },
};

export class WirelessReconnect {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = true;

  constructor(
    private store: WirelessDevices = wirelessDevices,
    private adb: ReconnectBackend = backend,
    private discover = discoverWirelessPort,
  ) {}

  async check(): Promise<void> {
    const devices = await this.adb.devices();
    await this.store.remember(devices);
    await Promise.all((await this.store.list()).filter((target) => target.enabled).map(async (target) => {
      if (devices.some((device) => device.state === 'device' && device.hardwareSerial === target.hardwareSerial)) return;
      try {
        const port = await this.discover(target.host, target.hardwareSerial);
        if (port === undefined) return;
        // A deliberate Disconnect pauses retries, including across server restarts.
        if (!(await this.store.list()).find((entry) => entry.hardwareSerial === target.hardwareSerial)?.enabled) return;
        const address = `${target.host}:${port}`;
        if (!await this.adb.connect(address)) return;
        if (await this.adb.identity(address) !== target.hardwareSerial) {
          if (!devices.some((device) => device.serial === address && device.state === 'device')) await this.adb.disconnect(address);
          return;
        }
        await this.store.remember([{ serial: address, state: 'device', hardwareSerial: target.hardwareSerial, model: '', product: '', transportId: '' }]);
        const oldAddress = `${target.host}:${target.port}`;
        if (oldAddress !== address && devices.some((device) => device.serial === oldAddress && device.state === 'offline')) {
          await this.adb.disconnect(oldAddress);
        }
        logger.info(`Wireless device ${target.hardwareSerial} reconnected at ${address}`);
      } catch (error) {
        logger.debug(`Wireless reconnect for ${target.hardwareSerial}: ${error}`);
      }
    }));
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const poll = () => {
      this.running = this.check().catch((error) => { logger.error(`Wireless discovery: ${error}`); }).finally(() => {
        if (!this.stopped) this.timer = setTimeout(poll, 10000);
      });
    };
    poll();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}

export const wirelessReconnect = new WirelessReconnect();
