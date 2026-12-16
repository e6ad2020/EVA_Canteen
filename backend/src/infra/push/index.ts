import type { FastifyBaseLogger } from 'fastify';

import type { Env } from '../../config/env.js';
import { FcmNotificationAdapter } from './fcm.adapter.js';
import { NoopNotificationAdapter } from './noop.adapter.js';
import type { NotificationPort } from './notification.port.js';

export * from './fcm-message-builder.js';
export * from './fcm.adapter.js';
export * from './noop.adapter.js';
export * from './notification.port.js';

export function createNotificationAdapter(
  env: Pick<Env, 'FIREBASE_SERVICE_ACCOUNT_B64'>,
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>,
): NotificationPort {
  if (!env.FIREBASE_SERVICE_ACCOUNT_B64) {
    logger?.info(
      { event: 'push_notifications_disabled' },
      'Push notifications disabled (FIREBASE_SERVICE_ACCOUNT_B64 unset).',
    );
    return new NoopNotificationAdapter();
  }

  try {
    const adapter = FcmNotificationAdapter.fromServiceAccountB64(env.FIREBASE_SERVICE_ACCOUNT_B64);
    logger?.info(
      { event: 'push_notifications_enabled' },
      'Push notifications enabled (Firebase Cloud Messaging HTTP v1).',
    );
    return adapter;
  } catch (err) {
    logger?.error(
      { err, event: 'push_notifications_init_failed' },
      'Failed to initialize Firebase Cloud Messaging; falling back to noop push adapter.',
    );
    return new NoopNotificationAdapter();
  }
}
