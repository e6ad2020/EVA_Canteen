import type { Env } from '../../config/env.js';

export function isOriginAllowed(
  origin: string | undefined,
  env: Pick<Env, 'CORS_ORIGINS' | 'NODE_ENV'>,
): boolean {
  if (!origin) {
    return true;
  }
  if (env.CORS_ORIGINS.includes(origin)) {
    return true;
  }
  if (env.NODE_ENV !== 'production') {
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}
