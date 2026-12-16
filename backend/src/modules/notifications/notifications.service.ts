import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import type { DbClient } from '../../infra/db/client.js';
import { devicePushTokens, translations } from '../../infra/db/schema/index.js';
import {
  buildOrderReadyMulticastMessage,
  normalizePushLocale,
  type LocalizedItemTranslation,
  type PushLocale,
} from '../../infra/push/fcm-message-builder.js';
import { MAX_MULTICAST_TOKENS, type NotificationPort } from '../../infra/push/notification.port.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type { OrderReadyEvent } from '../../shared/events/event-bus.js';
import type { RegisterPushTokenBody } from './notifications.schemas.js';

function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

export interface NotificationsServiceDeps {
  db: DbClient | null;
  notificationPort: NotificationPort;
  publicAppUrl?: string;
  logger?: Pick<FastifyBaseLogger, 'warn' | 'error'>;
}

export class NotificationsService {
  private readonly db: DbClient | null;
  private readonly notificationPort: NotificationPort;
  private readonly publicAppUrl?: string;
  private readonly logger?: Pick<FastifyBaseLogger, 'warn' | 'error'>;

  constructor(deps: NotificationsServiceDeps) {
    this.db = deps.db;
    this.notificationPort = deps.notificationPort;
    this.publicAppUrl = deps.publicAppUrl;
    this.logger = deps.logger;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  async registerPushToken(
    userId: string,
    input: RegisterPushTokenBody,
  ): Promise<{
    registered: true;
    platform: RegisterPushTokenBody['platform'];
    locale: 'en' | 'ar';
  }> {
    const db = this.requireDb();
    const token = input.token.trim();
    const locale = normalizePushLocale(input.locale);
    const now = new Date();

    await db
      .insert(devicePushTokens)
      .values({
        token,
        userId,
        platform: input.platform,
        locale,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: devicePushTokens.token,
        set: {
          userId,
          platform: input.platform,
          locale,
          updatedAt: now,
        },
      });

    return {
      registered: true,
      platform: input.platform,
      locale,
    };
  }

  async unregisterPushToken(userId: string, rawToken: string): Promise<{ deleted: boolean }> {
    const db = this.requireDb();
    const token = rawToken.trim();
    const deletedRows = await db
      .delete(devicePushTokens)
      .where(and(eq(devicePushTokens.token, token), eq(devicePushTokens.userId, userId)))
      .returning({ id: devicePushTokens.id });

    return { deleted: deletedRows.length > 0 };
  }

  async handleOrderReady(
    event: OrderReadyEvent,
  ): Promise<{ sent: number; failed: number; pruned: number; skipped: string | null }> {
    if (!event.userId) {
      return { sent: 0, failed: 0, pruned: 0, skipped: 'guest_order' };
    }

    if (!this.notificationPort.enabled) {
      return { sent: 0, failed: 0, pruned: 0, skipped: 'disabled' };
    }

    const db = this.requireDb();
    const tokenRows = await db
      .select({ token: devicePushTokens.token, locale: devicePushTokens.locale })
      .from(devicePushTokens)
      .where(eq(devicePushTokens.userId, event.userId));

    if (tokenRows.length === 0) {
      return { sent: 0, failed: 0, pruned: 0, skipped: 'no_tokens' };
    }

    const tokensByLocale = new Map<PushLocale, string[]>();
    for (const row of tokenRows) {
      if (!row.token) continue;
      const locale = normalizePushLocale(row.locale);
      const list = tokensByLocale.get(locale) ?? [];
      list.push(row.token);
      tokensByLocale.set(locale, list);
    }

    const nameKeys = [
      ...new Set(
        event.items
          .filter((item) => !item.isDiscount && item.nameKeySnapshot.trim().length > 0)
          .map((item) => item.nameKeySnapshot.trim()),
      ),
    ];

    const translationsByKey = new Map<string, LocalizedItemTranslation>();
    if (nameKeys.length > 0) {
      try {
        const transRows = await db
          .select({ key: translations.key, en: translations.en, ar: translations.ar })
          .from(translations)
          .where(inArray(translations.key, nameKeys));
        for (const tr of transRows) {
          translationsByKey.set(tr.key, { en: tr.en, ar: tr.ar });
        }
      } catch (err) {
        this.logger?.warn({ err, event: 'push_translation_lookup_failed' });
      }
    }

    const messageItems = event.items.map((item) => ({
      nameKey: item.nameKeySnapshot,
      quantity: item.quantity,
      isDiscount: item.isDiscount,
    }));
    const sentAt = new Date().toISOString();

    let sent = 0;
    let failed = 0;
    const staleTokens: string[] = [];

    for (const [locale, tokens] of tokensByLocale.entries()) {
      for (const batch of chunkArray(tokens, MAX_MULTICAST_TOKENS)) {
        const message = buildOrderReadyMulticastMessage({
          orderId: event.orderId,
          orderNumber: event.orderNumber,
          pickupSequence: event.pickupSequence,
          items: messageItems,
          tokens: batch,
          locale,
          sentAt,
          publicAppUrl: this.publicAppUrl,
          translationsByKey,
        });

        try {
          const result = await this.notificationPort.sendMulticast(message);
          sent += result.sent;
          failed += result.failed;
          staleTokens.push(...result.invalidTokens);
        } catch (err) {
          failed += batch.length;
          this.logger?.error({
            err,
            event: 'push_send_multicast_failed',
            orderId: event.orderId,
          });
        }
      }
    }

    let pruned = 0;
    if (staleTokens.length > 0) {
      const deleted = await db
        .delete(devicePushTokens)
        .where(inArray(devicePushTokens.token, [...new Set(staleTokens)]))
        .returning({ id: devicePushTokens.id });
      pruned = deleted.length;
    }

    return { sent, failed, pruned, skipped: null };
  }
}
