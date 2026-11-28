import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { ScreenStream } from '../src/services/screen-stream';
import { setupScreenSocket } from '../src/socket/screen.socket';

test('routes scroll only to its active stream and rejects invalid positions and axes', async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(ScreenStream.prototype, 'start', async function (this: ScreenStream) {
    this.emit('metadata', { width: 1280, height: 800 });
  });
  mock.method(ScreenStream.prototype, 'stop', async () => {});
  const scroll = mock.method(ScreenStream.prototype, 'scroll', () => {});
  const server = createServer();
  const sockets = new Server(server);
  const namespace = sockets.of('/screen');
  setupScreenSocket(namespace);
  namespace.on('connection', (socket) => socket.on('test:fence', (ack) => ack()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const client = io(`http://127.0.0.1:${port}/screen`, { transports: ['websocket'] });
  t.after(() => { client.close(); sockets.close(); });
  await once(client, 'connect');
  const fence = () => client.timeout(1000).emitWithAck('test:fence');
  const event = { requestId: 1, x: 640, y: 400, videoWidth: 1280, videoHeight: 800, hScroll: 0, vScroll: -1 };
  client.emit('input:scroll', event);
  await fence();
  assert.equal(scroll.mock.callCount(), 0);
  const start = async (requestId: number) => {
    const ready = once(client, 'screen:metadata');
    client.emit('screen:start', { serial: 'tablet:5555', requestId });
    await ready;
  };
  await start(1);
  client.emit('input:scroll', event);
  await fence();
  assert.equal(scroll.mock.callCount(), 1);
  for (const invalid of [{ ...event, x: 1280 }, { ...event, hScroll: 17 }]) {
    const rejected = once(client, 'input:error');
    client.emit('input:scroll', invalid);
    assert.equal((await rejected)[0].message, 'Invalid scroll event');
  }
  assert.equal(scroll.mock.callCount(), 1);
  await start(2);
  client.emit('input:scroll', event);
  await fence();
  assert.equal(scroll.mock.callCount(), 1);
  client.emit('input:scroll', { ...event, requestId: 2 });
  await fence();
  assert.equal(scroll.mock.callCount(), 2);
  client.emit('screen:stop');
  client.emit('input:scroll', { ...event, requestId: 2 });
  await fence();
  assert.equal(scroll.mock.callCount(), 2);
});
