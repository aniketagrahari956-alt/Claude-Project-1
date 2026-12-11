import { createServer } from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { prisma } from './db';
import { logger } from './logger';
import { hub } from './realtime/hub';
import { startSensorSimulator, stopSensorSimulator } from './services/sensorSimulator';
import { recoverOrphanedRuns, stopAllRuns } from './services/simManager';

async function main() {
  await prisma.$connect();
  await recoverOrphanedRuns();
  const app = createApp();
  const server = createServer(app);
  server.headersTimeout = 65_000;
  server.requestTimeout = 120_000;
  hub.attach(server);
  startSensorSimulator();
  server.listen(config.PORT, () => logger.info({ port: config.PORT, env: config.NODE_ENV }, 'API listening'));

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    stopSensorSimulator();
    await stopAllRuns().catch((err) => logger.error({ err }, 'failed to stop runs'));
    hub.close();
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
