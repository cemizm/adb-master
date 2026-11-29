import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { PassThrough } from 'node:stream';
import { mock, test, TestContext } from 'node:test';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { adbService } from '../src/services/adb.service';
import { config } from '../src/config';
import { setupShellSocket } from '../src/socket/shell.socket';

async function setup(t: TestContext) {
  t.after(() => mock.restoreAll());
  const processes: ChildProcess[] = [];
  const spawn = mock.method(adbService, 'spawnProcess', () => {
    const child = new ChildProcess();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    mock.method(child, 'kill', () => true);
    processes.push(child);
    return child;
  });
  const server = createServer();
  const sockets = new Server(server);
  const namespace = sockets.of('/shell');
  setupShellSocket(namespace);
  namespace.on('connection', (socket) => socket.on('test:fence', (ack) => ack()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = io(`http://127.0.0.1:${(server.address() as { port: number }).port}/shell`, { transports: ['websocket'] });
  t.after(() => { client.close(); sockets.close(); });
  await once(client, 'connect');
  const fence = () => client.timeout(1000).emitWithAck('test:fence');
  const open = async () => {
    client.emit('shell:open', { serial: 'tablet:5555' });
    await fence();
    return processes[processes.length - 1];
  };
  return { client, spawn, fence, open };
}

test('starts a PTY shell, reports readiness on output and forwards terminal input unchanged', async (t) => {
  const { client, spawn, fence, open } = await setup(t);
  let readyCount = 0;
  client.on('shell:ready', () => readyCount++);
  const child = await open();
  assert.deepEqual(spawn.mock.calls[0].arguments, ['tablet:5555', ['shell', '-tt']]);
  assert.equal(readyCount, 0);
  const ready = once(client, 'shell:ready');
  const output = once(client, 'shell:output');
  child.stdout!.emit('data', Buffer.from('tablet:/ $ '));
  await ready;
  assert.deepEqual((await output)[0], { data: 'tablet:/ $ ' });
  const input = 'pwd\r\x1b[A\x03';
  client.emit('shell:input', { data: input });
  await fence();
  assert.equal(child.stdin!.read().toString(), input);
  const nextOutput = once(client, 'shell:output');
  child.stdout!.emit('data', Buffer.from('/sdcard\r\n'));
  await nextOutput;
  assert.equal(readyCount, 1);
  const closed = once(client, 'shell:close');
  child.emit('close', 0);
  await closed;
});

test('late output and close events from a replaced shell do not affect the new session', async (t) => {
  const { client, fence, open } = await setup(t);
  const previous = await open();
  const child = await open();
  const outputs: string[] = [];
  let closed = false;
  client.on('shell:output', ({ data }) => outputs.push(data));
  client.on('shell:close', () => { closed = true; });
  previous.stdout!.emit('data', Buffer.from('old output'));
  previous.emit('close', 0);
  client.emit('shell:input', { data: 'pwd\r' });
  await fence();
  assert.equal(closed, false);
  assert.deepEqual(outputs, []);
  assert.equal(child.stdin!.read().toString(), 'pwd\r');
  const output = once(client, 'shell:output');
  child.stdout!.emit('data', Buffer.from('new output'));
  await output;
  assert.deepEqual(outputs, ['new output']);
});

test('reports process and stdin errors and cleans up sessions on close and disconnect', async (t) => {
  const { client, fence, open } = await setup(t);
  for (const source of ['process', 'stdin']) {
    const child = await open();
    const error = once(client, 'shell:error');
    (source === 'process' ? child : child.stdin!).emit('error', new Error(`${source} failed`));
    assert.equal((await error)[0].message, `${source} failed`);
    client.emit('shell:input', { data: 'ignored' });
    await fence();
    assert.equal(child.stdin!.read(), null);
  }
  const closedChild = await open();
  client.emit('shell:close');
  await fence();
  assert.equal((closedChild.kill as ReturnType<typeof mock.fn>).mock.callCount(), 1);
  const disconnectedChild = await open();
  const killed = new Promise<void>((resolve) => mock.method(disconnectedChild, 'kill', () => { resolve(); return true; }));
  client.disconnect();
  await killed;
});

test('times out an unresponsive shell instead of staying at Connecting indefinitely', async (t) => {
  const { client, open } = await setup(t);
  const previousTimeout = config.commandTimeout;
  config.commandTimeout = 50;
  t.after(() => { config.commandTimeout = previousTimeout; });
  const error = once(client, 'shell:error');
  await open();
  assert.match((await error)[0].message, /timed out/i);
});
