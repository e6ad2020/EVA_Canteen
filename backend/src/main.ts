import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDbClient } from './infra/db/client.js';
import { createDbPool, pingDatabase } from './infra/db/pool.js';

async function bootstrap(): Promise<void> {
  const env = parseEnv();
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be configured to start the server.');
  }

  const pool = createDbPool(env.DATABASE_URL, {
    sslMode: env.DATABASE_SSL,
    nodeEnv: env.NODE_ENV,
  });
  const db = createDbClient(pool);
  const app = await buildApp({
    env,
    db,
    checkDatabase: () => pingDatabase(pool),
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ event: 'shutdown_started', signal }, 'Graceful shutdown initiated');

    const forceExitTimer = setTimeout(() => {
      app.log.error({ event: 'shutdown_timeout' }, 'Shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    try {
      await app.close();
      await pool.end();
      clearTimeout(forceExitTimer);
      app.log.info({ event: 'shutdown_completed' }, 'Server and database pool closed cleanly');
      process.exit(0);
    } catch (err) {
      app.log.error({ err, event: 'shutdown_failed' }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    await app.listen({ host: env.HOST, port: env.PORT });
    app.log.info(
      {
        event: 'server_started',
        host: env.HOST,
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
      },
      'EVA Canteen API server listening',
    );
  } catch (err) {
    app.log.error({ err, event: 'startup_failed' }, 'Failed to start server');
    await pool.end().catch(() => undefined);
    process.exit(1);
  }
}

void bootstrap();
