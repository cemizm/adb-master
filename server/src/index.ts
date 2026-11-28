import { createServer } from 'http';
import { createApp } from './app';
import { createSocketServer } from './socket';
import { config } from './config';
import { logger } from './utils/logger';
import { stopScreenStreams } from './services/screen-stream';
import { wirelessReconnect } from './services/wireless-reconnect';

const app = createApp();
const httpServer = createServer(app);
const socketServer = createSocketServer(httpServer);

httpServer.listen(config.port, () => {
  logger.info(`ADB Master server running on http://localhost:${config.port}`);
  wirelessReconnect.start();
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down...');
  const stopped = stopScreenStreams();
  const discoveryStopped = wirelessReconnect.stop();
  socketServer.disconnectSockets(true);
  httpServer.close();
  await Promise.all([stopped, discoveryStopped]);
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
