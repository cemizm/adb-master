import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';
import { createApp } from '../src/app';
import { adbService } from '../src/services/adb.service';
import { deviceService } from '../src/services/device.service';

test('passes pairing details to ADB with leading zeros intact and reports native failures', async (t) => {
  t.after(() => mock.restoreAll());
  let result = { exitCode: 0, stdout: 'Successfully paired to 192.168.1.42:38001 [guid=tablet]\n', stderr: '' };
  const execute = mock.method(adbService, 'execute', async () => result);
  assert.equal((await deviceService.pairDevice('192.168.1.42', 38001, '012345')).success, true);
  assert.deepEqual(execute.mock.calls[0].arguments, [['pair', '192.168.1.42:38001', '012345'], 30000]);
  result = { exitCode: 1, stdout: '', stderr: 'Failed to pair: incorrect code' };
  assert.deepEqual(await deviceService.pairDevice('192.168.1.42', 38001, '012345'), { success: false, message: 'Failed to pair: incorrect code' });
  result = { exitCode: 0, stdout: 'Failed: protocol fault', stderr: '' };
  assert.equal((await deviceService.pairDevice('192.168.1.42', 38001, '012345')).success, false);
});

test('pairing API validates host, explicit pairing port and six-digit string codes before calling ADB', async (t) => {
  t.after(() => mock.restoreAll());
  let success = true;
  const pair = mock.method(deviceService, 'pairDevice', async () => ({ success, message: success ? 'Successfully paired' : 'Incorrect code' }));
  const server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/devices/pair`;
  const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const valid = { host: '192.168.1.42', port: 38001, code: '012345' };
  assert.equal((await post(valid)).status, 200);
  assert.deepEqual(pair.mock.calls[0].arguments, [valid.host, valid.port, valid.code]);
  for (const invalid of [
    { ...valid, code: '12345' }, { ...valid, code: '1234567' }, { ...valid, code: 123456 },
    { ...valid, code: '12345x' }, { ...valid, port: undefined }, { ...valid, port: 0 },
    { ...valid, port: 65536 }, { ...valid, host: '127.0.0.1; id' },
  ]) assert.equal((await post(invalid)).status, 400);
  assert.equal(pair.mock.callCount(), 1);
  success = false;
  const rejected = await post(valid);
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), { error: 'Incorrect code', code: 400 });
});
