import { createRequire } from 'node:module';
import type { LoggerOptions } from 'pino';

import type { Env } from '../config/env.js';

const require = createRequire(import.meta.url);

function canResolvePinoPretty(): boolean {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export function buildLoggerOptions(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): LoggerOptions {
  const baseOptions: LoggerOptions = {
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.secret',
        '*.supabaseServiceRoleKey',
      ],
      censor: '[REDACTED]',
    },
  };

  if (env.NODE_ENV === 'development' && canResolvePinoPretty()) {
    return {
      ...baseOptions,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      },
    };
  }

  return baseOptions;
}
