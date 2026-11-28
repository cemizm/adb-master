import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';
import { createApp } from '../src/app';
import { adbService } from '../src/services/adb.service';

test('removed tunnel and HTTP polling endpoints return 404 without calling ADB', async (t) => {
  t.after(() => mock.restoreAll());
  const execute = mock.method(adbService, 'execute', async () => {
    throw new Error('Removed endpoints must not invoke ADB');
  });
  const spawn = mock.method(adbService, 'spawnProcess', () => {
    throw new Error('Removed endpoints must not open a device process');
  });
  const server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [method, path] of [
    ['GET', '/relay/status'],
    ['POST', '/devices/tablet/shell/session'],
    ['GET', '/devices/tablet/shell/session'],
    ['POST', '/devices/tablet/shell/session/input'],
    ['DELETE', '/devices/tablet/shell/session'],
    ['POST', '/devices/tablet/logcat/stream'],
    ['GET', '/devices/tablet/logcat/stream'],
    ['DELETE', '/devices/tablet/logcat/stream'],
    ['GET', '/devices/tablet/screen/frame'],
  ]) {
    const response = await fetch(`${base}${path}`, { method });
    await response.text();
    assert.equal(response.status, 404, `${method} ${path}`);
  }
  assert.equal(execute.mock.callCount(), 0);
  assert.equal(spawn.mock.callCount(), 0);
});
