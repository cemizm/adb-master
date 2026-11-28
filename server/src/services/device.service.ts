import { Device } from '../types';
import { adbService } from './adb.service';
import { parseDeviceList } from '../utils/adb-parser';
import { DeviceNames } from './device-names';
import { AppError } from '../middleware/error-handler';
import { WirelessDevices, wirelessDevices } from './wireless-devices';

export class DeviceService {
  private cachedDevices: Device[] = [];
  private identities = new Map<string, Promise<string | undefined>>();

  constructor(private names = new DeviceNames(), private wireless: WirelessDevices = wirelessDevices) {}

  private hardwareSerial(device: Device): Promise<string | undefined> {
    const key = `${device.serial}/${device.transportId}`;
    const cached = this.identities.get(key);
    if (cached) return cached;
    if (device.state !== 'device') return Promise.resolve(undefined);
    const identity = adbService.executeForDevice(device.serial, ['shell', 'getprop', 'ro.serialno'], 5000)
      .then((result) => {
        const value = result.stdout.trim();
        if (result.exitCode !== 0 || !value || /^(unknown|null)$/i.test(value)) return undefined;
        return value;
      })
      .catch(() => undefined)
      .then((value) => {
        if (!value) this.identities.delete(key);
        return value;
      });
    this.identities.set(key, identity);
    return identity;
  }

  async getDevices(): Promise<Device[]> {
    const result = await adbService.execute(['devices', '-l']);
    const devices = parseDeviceList(result.stdout);
    const connections = new Set(devices.map((device) => `${device.serial}/${device.transportId}`));
    for (const key of this.identities.keys()) {
      if (!connections.has(key)) this.identities.delete(key);
    }
    this.cachedDevices = await Promise.all(devices.map(async (device) => {
      const hardwareSerial = await this.hardwareSerial(device);
      const name = hardwareSerial ? await this.names.get(hardwareSerial) : undefined;
      return { ...device, hardwareSerial, name };
    }));
    await this.wireless.remember(this.cachedDevices);
    const targets = await this.wireless.list();
    this.cachedDevices = this.cachedDevices.map((device) => {
      const target = targets.find((entry) => `${entry.host}:${entry.port}` === device.serial);
      return target ? { ...device, autoReconnect: target.enabled } : device;
    });
    return this.cachedDevices;
  }

  async setName(serial: string, name: string): Promise<Device> {
    const device = await this.getDevice(serial);
    if (!device) throw new AppError(404, 'Device not found');
    if (device.state !== 'device' || !device.hardwareSerial) {
      throw new AppError(409, 'Connect the device so its hardware serial can be identified before naming it');
    }
    await this.names.set(device.hardwareSerial, name);
    const updated = { ...device, name: name || undefined };
    this.cachedDevices = this.cachedDevices.map((entry) => entry.serial === serial ? updated : entry);
    return updated;
  }

  async getDevice(serial: string): Promise<Device | undefined> {
    const devices = await this.getDevices();
    return devices.find((d) => d.serial === serial);
  }

  getCachedDevices(): Device[] {
    return this.cachedDevices;
  }

  async connectDevice(host: string, port: number): Promise<{ success: boolean; message: string }> {
    const address = `${host}:${port}`;
    const result = await adbService.execute(['connect', address]);
    const output = result.stdout.trim() || result.stderr.trim();
    const success = output.includes('connected to');
    if (success) await this.wireless.setEnabled(address, true);
    return { success, message: output };
  }

  async pairDevice(host: string, port: number, code: string): Promise<{ success: boolean; message: string }> {
    const result = await adbService.execute(['pair', `${host}:${port}`, code], 30000);
    const message = result.stdout.trim() || result.stderr.trim() || 'ADB pairing failed';
    const success = result.exitCode === 0 && /Successfully paired to\s/i.test(message);
    return { success, message };
  }

  async disconnectDevice(address: string): Promise<{ success: boolean; message: string }> {
    await this.wireless.setEnabled(address, false);
    const result = await adbService.execute(['disconnect', address]);
    const output = result.stdout.trim() || result.stderr.trim();
    const success = output.includes('disconnected');
    return { success, message: output };
  }

  async enableTcpip(serial: string, port: number): Promise<{ success: boolean; message: string }> {
    const result = await adbService.executeForDevice(serial, ['tcpip', String(port)]);
    const output = result.stdout.trim() || result.stderr.trim();
    const success = output.includes('restarting in TCP mode') || result.exitCode === 0;
    return { success, message: output };
  }
}

export const deviceService = new DeviceService();
