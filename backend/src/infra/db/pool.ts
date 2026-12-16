import pg from 'pg';

import type { Env } from '../../config/env.js';

const { Pool } = pg;

const DEFAULT_PING_TIMEOUT_MS = 3_000;

export type DatabaseSslMode = Env['DATABASE_SSL'];

export interface CreateDbPoolOptions {
  sslMode?: DatabaseSslMode;
  nodeEnv?: Env['NODE_ENV'];
  max?: number;
}

export function resolveSslConfig(
  databaseUrl: string,
  options: Pick<CreateDbPoolOptions, 'sslMode' | 'nodeEnv'> = {},
): false | { rejectUnauthorized: boolean } | undefined {
  const sslMode = options.sslMode ?? 'auto';

  if (sslMode === 'disable') {
    return undefined;
  }
  if (sslMode === 'require') {
    return { rejectUnauthorized: false };
  }
  if (sslMode === 'verify-full') {
    return { rejectUnauthorized: true };
  }

  try {
    const parsed = new URL(databaseUrl);
    const urlSslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (urlSslMode === 'disable') {
      return undefined;
    }
    if (urlSslMode === 'verify-full') {
      return { rejectUnauthorized: true };
    }
    if (urlSslMode === 'require' || urlSslMode === 'verify-ca') {
      return { rejectUnauthorized: false };
    }

    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === 'postgres') {
      return undefined;
    }

    if (
      host.includes('supabase.') ||
      host.includes('neon.tech') ||
      host.includes('render.com') ||
      options.nodeEnv === 'production'
    ) {
      return { rejectUnauthorized: false };
    }

    return undefined;
  } catch {
    return options.nodeEnv === 'production' ? { rejectUnauthorized: false } : undefined;
  }
}

export function createDbPool(databaseUrl: string, options: CreateDbPoolOptions = {}): pg.Pool {
  const ssl = resolveSslConfig(databaseUrl, options);
  return new Pool({
    connectionString: databaseUrl,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl,
  });
}

export async function pingDatabase(
  pool: pg.Pool,
  timeoutMs = DEFAULT_PING_TIMEOUT_MS,
): Promise<{ status: 'up'; latencyMs: number }> {
  const startedAt = performance.now();
  let timer: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Database ping timed out after ${String(timeoutMs)}ms`));
    }, timeoutMs);
    timer.unref();
  });

  try {
    await Promise.race([pool.query('SELECT 1'), timeoutPromise]);
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    return { status: 'up', latencyMs };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
