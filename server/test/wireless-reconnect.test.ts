import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock, test, TestContext } from 'node:test';
import * as dnsPacket from 'dns-packet';
import { Device } from '../src/types';
import { advertisedPort, discoverWirelessPort } from '../src/services/wireless-discovery';
import { WirelessDevices } from '../src/services/wireless-devices';
import { WirelessReconnect } from '../src/services/wireless-reconnect';
import { DeviceService } from '../src/services/device.service';
import { adbService } from '../src/services/adb.service';

const serial = 'TABLET-ONE';
const oldAddress = '192.168.1.42:40001';
const newAddress = '192.168.1.42:42002';
const device = (address = oldAddress, state: Device['state'] = 'device'): Device => ({
  serial: address, state, hardwareSerial: state === 'device' ? serial : undefined,
  model: 'Tablet', product: 'Tablet', transportId: '1',
});

async function storeFor(t: TestContext): Promise<{ store: WirelessDevices; file: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adb-wireless-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'wireless.json');
  return { store: new WirelessDevices(file), file };
}

function advertisement(identity = serial, service = '_adb-tls-connect._tcp.local', port = 42002, txtSerial?: string): dnsPacket.DecodedPacket {
  const name = `adb-${identity}-random.${service}`;
  return dnsPacket.decode(dnsPacket.encode({
    type: 'response',
    answers: [{ type: 'PTR', name: service, ttl: 120, data: name }],
    additionals: [
      { type: 'SRV', name, ttl: 120, data: { port, priority: 0, weight: 0, target: 'tablet.local' } },
      ...(txtSerial ? [{ type: 'TXT' as const, name, ttl: 120, data: [Buffer.from(`serial=${txtSerial}`)] }] : []),
    ],
  }));
}

test('persists verified identities and pause state across address changes and restart', async (t) => {
  const { store, file } = await storeFor(t);
  await store.remember([device(), device('192.168.1.43:40001', 'unauthorized'), device('USB-SERIAL')]);
  assert.equal((await store.list()).length, 1);
  await store.setEnabled(oldAddress, false);
  await store.remember([device(newAddress)]);
  const restarted = new WirelessDevices(file);
  assert.deepEqual(await restarted.list(), [{ hardwareSerial: serial, host: '192.168.1.42', port: 42002, enabled: false }]);
  await restarted.setEnabled('192.168.1.42:43003', true);
  assert.equal((await restarted.list())[0].enabled, true, 'Manual reconnect resumes even with a different port');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('accepts TLS advertisements for the expected identity only, including Android 17 TXT records', () => {
  assert.equal(advertisedPort(advertisement(), serial), 42002);
  assert.equal(advertisedPort(advertisement('instance-guid', undefined, 42002, serial), serial), 42002);
  assert.equal(advertisedPort(advertisement(serial, undefined, 42002, 'OTHER-TABLET'), serial), undefined);
  assert.equal(advertisedPort(advertisement('OTHER-TABLET'), serial), undefined);
  assert.equal(advertisedPort(advertisement(serial, '_adb-tls-pairing._tcp.local'), serial), undefined);
  assert.equal(advertisedPort(advertisement(serial, undefined, 0), serial), undefined);
  const goodbye = advertisement();
  goodbye.additionals![0].ttl = 0;
  assert.equal(advertisedPort(goodbye, serial), undefined);
});

test('queries a device directly over UDP, ignores malformed packets, and closes on response or timeout', async (t) => {
  const server = createSocket('udp4');
  await new Promise<void>((resolve) => server.bind(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  let answer = true;
  server.on('message', (message, remote) => {
    assert.equal(message.readUInt16BE(message.length - 2), 0x8001, 'Requests a unicast mDNS response');
    assert.equal(dnsPacket.decode(message).questions![0].name, '_adb-tls-connect._tcp.local');
    if (!answer) return;
    server.send(Buffer.from([0]), remote.port, remote.address);
    server.send(dnsPacket.encode(advertisement('OTHER-TABLET')), remote.port, remote.address);
    server.send(dnsPacket.encode(advertisement()), remote.port, remote.address);
  });
  const port = server.address().port;
  assert.equal(await discoverWirelessPort('127.0.0.1', serial, 1000, port), 42002);
  answer = false;
  assert.equal(await discoverWirelessPort('127.0.0.1', serial, 30, port), undefined);
});

test('recovers a changed port after server restart and removes only the stale offline transport', async (t) => {
  const { store, file } = await storeFor(t);
  await store.remember([device()]);
  const calls: string[] = [];
  const restarted = new WirelessDevices(file);
  const reconnect = new WirelessReconnect(restarted, {
    devices: async () => [device(oldAddress, 'offline')],
    connect: async (address) => { calls.push(`connect ${address}`); return true; },
    identity: async () => serial,
    disconnect: async (address) => { calls.push(`disconnect ${address}`); },
  }, async (host, identity) => {
    assert.equal(host, '192.168.1.42');
    assert.equal(identity, serial);
    return 42002;
  });
  await reconnect.check();
  assert.deepEqual(calls, [`connect ${newAddress}`, `disconnect ${oldAddress}`]);
  assert.equal((await new WirelessDevices(file).list())[0].port, 42002);
});

test('skips online or deliberately disconnected tablets and checks a pause made during discovery', async (t) => {
  const { store } = await storeFor(t);
  await store.remember([device()]);
  let devices = [device()];
  let discoveries = 0;
  const reconnect = new WirelessReconnect(store, {
    devices: async () => devices,
    connect: async () => { assert.fail('Must not reconnect'); },
    identity: async () => serial,
    disconnect: async () => {},
  }, async () => {
    discoveries++;
    await store.setEnabled(oldAddress, false);
    return 42002;
  });
  await reconnect.check();
  assert.equal(discoveries, 0);
  devices = [];
  await store.setEnabled(oldAddress, false);
  await reconnect.check();
  assert.equal(discoveries, 0);
  await store.setEnabled(oldAddress, true);
  await reconnect.check();
  assert.equal(discoveries, 1);
});

test('rejects an unexpected physical tablet without replacing the remembered identity', async (t) => {
  const { store } = await storeFor(t);
  await store.remember([device()]);
  const disconnected: string[] = [];
  const reconnect = new WirelessReconnect(store, {
    devices: async () => [], connect: async () => true,
    identity: async () => 'OTHER-TABLET',
    disconnect: async (address) => { disconnected.push(address); },
  }, async () => 42002);
  await reconnect.check();
  assert.deepEqual(disconnected, [newAddress]);
  assert.equal((await store.list())[0].port, 40001);
});

test('manual Disconnect pauses retries and only a successful Connect WiFi resumes them', async (t) => {
  t.after(() => mock.restoreAll());
  const { store } = await storeFor(t);
  await store.remember([device()]);
  let result = { stdout: `disconnected ${oldAddress}`, stderr: '', exitCode: 0 };
  mock.method(adbService, 'execute', async () => result);
  const service = new DeviceService(undefined, store);
  await service.disconnectDevice(oldAddress);
  assert.equal((await store.list())[0].enabled, false);
  result = { stdout: '', stderr: 'Connection refused', exitCode: 1 };
  assert.equal((await service.connectDevice('192.168.1.42', 42002)).success, false);
  assert.equal((await store.list())[0].enabled, false);
  result = { stdout: `connected to ${newAddress}`, stderr: '', exitCode: 0 };
  assert.equal((await service.connectDevice('192.168.1.42', 42002)).success, true);
  assert.equal((await store.list())[0].enabled, true);
});
