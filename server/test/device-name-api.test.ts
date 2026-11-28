import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';
import { createApp } from '../src/app';
import { deviceService } from '../src/services/device.service';

test('name API trims and clears names, rejecting malformed payloads before writing', async (t) => {
  t.after(() => mock.restoreAll());
  const update = mock.method(deviceService, 'setName', async (serial: string, name: string) => ({ serial, name: name || undefined }));
  const server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/devices/tablet%3A5555/name`;
  const put = (body: unknown) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const saved = await put({ name: '  Elif  ' });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { data: { serial: 'tablet:5555', name: 'Elif' } });
  const cleared = await put({ name: '  ' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), { data: { serial: 'tablet:5555' } });
  for (const invalid of [{ name: 'x'.repeat(81) }, { name: 123 }, {}]) {
    assert.equal((await put(invalid)).status, 400);
  }
  assert.equal(update.mock.callCount(), 2);
});
