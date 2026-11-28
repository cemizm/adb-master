import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { adbService } from '../src/services/adb.service';
import { DeviceNames } from '../src/services/device-names';
import { DeviceService } from '../src/services/device.service';
import { WirelessDevices } from '../src/services/wireless-devices';

test('persists concurrent names, restores them after restart and clears one without losing another', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adb-master-names-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'device-names.json');
  const names = new DeviceNames(file);
  await Promise.all([names.set('hardware-one', 'Elif'), names.set('hardware-two', 'Emir')]);
  const restarted = new DeviceNames(file);
  assert.equal(await restarted.get('hardware-one'), 'Elif');
  assert.equal(await restarted.get('hardware-two'), 'Emir');
  await restarted.set('hardware-one', '');
  assert.equal(await new DeviceNames(file).get('hardware-one'), undefined);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { 'hardware-two': 'Emir' });
  assert.deepEqual(await readdir(directory), ['device-names.json']);
});

test('keeps names across ADB address changes and restart without assigning them to a different tablet', async (t) => {
  t.after(() => mock.restoreAll());
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adb-master-identity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'device-names.json');
  const names = new DeviceNames(file);
  let address = '192.168.1.10:5555';
  let transportId = '1';
  let hardwareSerial = 'TABLET-ONE';
  mock.method(adbService, 'execute', async () => ({ stdout: `List of devices attached\n${address} device model:Fire product:Fire transport_id:${transportId}\n`, stderr: '', exitCode: 0 }));
  const identity = mock.method(adbService, 'executeForDevice', async () => ({ stdout: hardwareSerial, stderr: '', exitCode: 0 }));
  const devices = new DeviceService(names, new WirelessDevices(path.join(directory, 'wireless.json')));
  await devices.setName(address, 'Elif');
  assert.equal((await devices.getDevices())[0].name, 'Elif');
  assert.equal(identity.mock.callCount(), 1, 'Hardware identity is cached for this connection');
  address = '192.168.1.20:37947';
  transportId = '2';
  assert.equal((await devices.getDevices())[0].name, 'Elif');
  const restarted = new DeviceService(new DeviceNames(file), new WirelessDevices(path.join(directory, 'wireless.json')));
  assert.equal((await restarted.getDevices())[0].name, 'Elif');
  hardwareSerial = 'TABLET-TWO';
  transportId = '3';
  assert.equal((await devices.getDevices())[0].name, undefined, 'Another tablet reused the same IP/port');
});

test('refuses naming when a stable hardware identity cannot be read and retries discovery later', async (t) => {
  t.after(() => mock.restoreAll());
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adb-master-discovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  mock.method(adbService, 'execute', async () => ({ stdout: 'List of devices attached\ntablet:5555 device transport_id:1\n', stderr: '', exitCode: 0 }));
  let hardwareSerial = 'unknown';
  mock.method(adbService, 'executeForDevice', async () => ({ stdout: hardwareSerial, stderr: '', exitCode: 0 }));
  const devices = new DeviceService(new DeviceNames(path.join(directory, 'device-names.json')));
  await assert.rejects(devices.setName('tablet:5555', 'Test'), /hardware serial/);
  hardwareSerial = 'RECOVERED-TABLET';
  assert.equal((await devices.getDevices())[0].hardwareSerial, 'RECOVERED-TABLET');
});
