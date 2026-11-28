import { createServer } from 'http';
import { createApp } from './app';
import { createSocketServer } from './socket';
import { config } from './config';
import { logger } from './utils/logger';
import { RelayClient } from './relay/relay-client';
import { stopScreenStreams } from './services/screen-stream';

const app = createApp();
const httpServer = createServer(app);
const socketServer = createSocketServer(httpServer);

let relayClient: RelayClient | null = null;

httpServer.listen(config.port, () => {
  logger.info(`ADB Master server running on http://localhost:${config.port}`);

  if (config.relayUrl) {
    logger.info('Relay URL configured, starting relay client...');
    relayClient = new RelayClient(
      config.relayUrl,
      config.port,
      config.relayPassword || undefined,
    );
    relayClient.start().catch((err) => {
      logger.error(`Failed to start relay client: ${err}`);
    });
  }
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down...');
  if (relayClient) {
    relayClient.stop();
  }
  const stopped = stopScreenStreams();
  socketServer.disconnectSockets(true);
  httpServer.close();
  await stopped;
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
