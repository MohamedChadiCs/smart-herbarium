import { buildApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { pool } from './database/db';

const app = buildApp();
const server = app.listen(env.PORT, () => logger.info(`API listening on :${env.PORT}`));

const shutdown = (signal: string) => {
  logger.info(`${signal} received, shutting down`);
  server.close(() => { void pool.end().then(() => process.exit(0)); });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
