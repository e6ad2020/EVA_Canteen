import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';
import { z } from 'zod';

import { createDbPool } from './pool.js';

export function resolveMigrationsFolder(): string {
  return fileURLToPath(new URL('./migrations', import.meta.url));
}

export async function runMigrations(
  pool: pg.Pool,
  migrationsFolder = resolveMigrationsFolder(),
): Promise<void> {
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder });
}

const cliEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DIRECT_URL: z.string().trim().optional(),
  DATABASE_URL: z.string().trim().optional(),
  DATABASE_SSL: z.enum(['auto', 'disable', 'require', 'verify-full']).default('auto'),
});

async function runCli(): Promise<void> {
  const parsed = cliEnvSchema.parse(process.env);
  const connectionString =
    (parsed.DIRECT_URL && parsed.DIRECT_URL.length > 0 ? parsed.DIRECT_URL : undefined) ??
    (parsed.DATABASE_URL && parsed.DATABASE_URL.length > 0 ? parsed.DATABASE_URL : undefined);

  if (!connectionString) {
    throw new Error('DIRECT_URL or DATABASE_URL must be set to run migrations.');
  }

  const pool = createDbPool(connectionString, {
    sslMode: parsed.DATABASE_SSL,
    nodeEnv: parsed.NODE_ENV,
    max: 2,
  });

  try {
    const folder = resolveMigrationsFolder();
    await runMigrations(pool, folder);
    console.log(JSON.stringify({ event: 'migrations_applied', folder }));
  } finally {
    await pool.end();
  }
}

const isExecutedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  runCli().catch((err: unknown) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
}
