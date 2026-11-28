import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { adbService } from '../src/services/adb.service';
import { ScreenStream } from '../src/services/screen-stream';

const options = { fps: 30, bitRate: 4000000, maxSize: 1280 };
const ok = (stdout = '') => ({ stdout, stderr: '', exitCode: 0 });

test('cancelling during push removes its temporary file and never starts a server', async (t) => {
  t.after(() => mock.restoreAll());
  let finishPush!: () => void;
  const pushing = new Promise<void>((resolve) => {
    finishPush = resolve;
  });
  const commands: string[][] = [];
  mock.method(adbService, 'executeForDevice', async (_serial: string, args: string[]) => {
    commands.push(args);
    if (args[0] === 'push') await pushing;
    return ok();
  });
  const spawn = mock.method(adbService, 'spawnProcess', () => {
    throw new Error('must not spawn');
  });
  const stream = new ScreenStream();
  const started = stream.start('tablet:5555', options);
  // access() is asynchronous; wait until the simulated push is in flight.
  while (!commands.length) await new Promise((resolve) => setImmediate(resolve));
  await stream.stop();
  finishPush();
  await started;
  assert.equal(spawn.mock.callCount(), 0);
  assert.ok(commands.some((command) => command[0] === 'shell' && command[1] === 'rm'));
});

test('forwards framed H.264 and removes only its own ADB forward on stop', async (t) => {
  t.after(() => mock.restoreAll());
  const server = createServer((socket) => {
    const wire = Buffer.alloc(13 + 12 + 5);
    wire.write('h264', 1);
    wire.writeUInt32BE(800, 5);
    wire.writeUInt32BE(1280, 9);
    wire.writeBigUInt64BE(1n << 63n, 13);
    wire.writeUInt32BE(5, 21);
    wire.set([0, 0, 0, 1, 0x67], 25);
    socket.write(wire);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const commands: string[][] = [];
  mock.method(adbService, 'executeForDevice', async (_serial: string, args: string[]) => {
    commands.push(args);
    if (args[0] === 'forward' && args[1] === 'tcp:0') return ok(String(port));
    if (args[0] === 'shell' && args[1] === 'wm') return ok('Physical size: 1200x1920');
    return ok();
  });
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: mock.fn(() => true),
  });
  mock.method(adbService, 'spawnProcess', () => child as any);
  const stream = new ScreenStream();
  t.after(() => stream.stop());
  const frame = once(stream, 'frame');
  let dimensions: unknown;
  stream.on('metadata', (value) => {
    dimensions = value;
  });
  await stream.start('tablet:5555', options);
  const [data, metadata] = await frame;
  assert.deepEqual(dimensions, { width: 800, height: 1280, sourceWidth: 1200, sourceHeight: 1920 });
  assert.deepEqual(data, Buffer.from([0, 0, 0, 1, 0x67]));
  assert.equal(metadata.configuration, true);
  await stream.stop();
  assert.equal(child.kill.mock.callCount(), 1);
  assert.ok(commands.some((command) => command.join(' ') === `forward --remove tcp:${port}`));
});
