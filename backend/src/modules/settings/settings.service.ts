import { inArray, eq, sql } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import { appSettings, auditLogs, translations } from '../../infra/db/schema/index.js';
import { ServiceUnavailableError, ValidationError } from '../../shared/errors/app-error.js';
import type { DomainEventBus } from '../../shared/events/event-bus.js';
import type { DbTransaction } from '../../shared/http/idempotency.js';
import type { RequestContext } from '../auth/auth.types.js';
import type { PaymentMethodsDto, SettingsDto, UpdateSettingsBody } from './settings.schemas.js';

export type DbExecutor = DbClient | DbTransaction;

const DEFAULT_PAYMENT_METHODS: PaymentMethodsDto = {
  cash: true,
  card: true,
  wallet: true,
};

function parsePaymentMethods(raw: unknown): PaymentMethodsDto {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_PAYMENT_METHODS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    cash: obj['cash'] !== false,
    card: obj['card'] !== false,
    wallet: obj['wallet'] !== false,
  };
}

function parseCatalogVersion(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) {
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    if (parsed >= 1) {
      return parsed;
    }
  }
  return 1;
}

export interface SettingsServiceDeps {
  db: DbClient | null;
  eventBus: DomainEventBus;
}

export class SettingsService {
  private readonly db: DbClient | null;
  private readonly eventBus: DomainEventBus;

  constructor(deps: SettingsServiceDeps) {
    this.db = deps.db;
    this.eventBus = deps.eventBus;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  async getSettings(executor?: DbExecutor): Promise<SettingsDto> {
    const runner = executor ?? this.requireDb();
    const [settingRows, currencyRows] = await Promise.all([
      runner
        .select()
        .from(appSettings)
        .where(inArray(appSettings.key, ['canteen_open', 'payment_methods', 'catalog_version'])),
      runner.select().from(translations).where(eq(translations.key, 'currency_symbol')).limit(1),
    ]);

    const byKey = new Map<string, unknown>();
    for (const row of settingRows) {
      byKey.set(row.key, row.value);
    }

    const canteenRaw = byKey.get('canteen_open');
    const canteenOpen = typeof canteenRaw === 'boolean' ? canteenRaw : true;
    const paymentMethods = parsePaymentMethods(byKey.get('payment_methods'));
    const catalogVersion = parseCatalogVersion(byKey.get('catalog_version'));

    const currencyRow = currencyRows[0];
    const currencySymbol = currencyRow && currencyRow.en.trim().length > 0 ? currencyRow.en : 'L.E';
    const currencySymbolAr =
      currencyRow && currencyRow.ar.trim().length > 0 ? currencyRow.ar : 'ج.م';

    return {
      canteenOpen,
      paymentMethods,
      currencySymbol,
      currencySymbolAr,
      catalogVersion,
    };
  }

  async bumpCatalogVersion(tx: DbTransaction, actorUserId?: string | null): Promise<number> {
    const now = new Date();
    const rows = await tx
      .insert(appSettings)
      .values({
        key: 'catalog_version',
        value: 2,
        updatedBy: actorUserId ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          value: sql`to_jsonb(COALESCE((${appSettings.value}::text)::int, 1) + 1)`,
          updatedBy: actorUserId ?? null,
          updatedAt: now,
        },
      })
      .returning({ value: appSettings.value });

    return parseCatalogVersion(rows[0]?.value);
  }

  async updateSettings(
    input: UpdateSettingsBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<SettingsDto> {
    const hasCurrencyEn = input.currencySymbol !== undefined;
    const hasCurrencyAr = input.currencySymbolAr !== undefined;
    if (
      input.canteenOpen === undefined &&
      input.paymentMethods === undefined &&
      !hasCurrencyEn &&
      !hasCurrencyAr
    ) {
      throw new ValidationError('Provide at least one setting field to update.');
    }

    const trimmedCurrencyEn = input.currencySymbol?.trim();
    const trimmedCurrencyAr = input.currencySymbolAr?.trim();
    if (hasCurrencyEn && (!trimmedCurrencyEn || trimmedCurrencyEn.length === 0)) {
      throw new ValidationError('currencySymbol cannot be empty.');
    }
    if (hasCurrencyAr && (!trimmedCurrencyAr || trimmedCurrencyAr.length === 0)) {
      throw new ValidationError('currencySymbolAr cannot be empty.');
    }

    const db = this.requireDb();
    const updatedSettings = await db.transaction(async (tx) => {
      const current = await this.getSettings(tx);
      const nextCanteenOpen = input.canteenOpen ?? current.canteenOpen;
      const nextPaymentMethods: PaymentMethodsDto = {
        cash: input.paymentMethods?.cash ?? current.paymentMethods.cash,
        card: input.paymentMethods?.card ?? current.paymentMethods.card,
        wallet: input.paymentMethods?.wallet ?? current.paymentMethods.wallet,
      };

      if (!nextPaymentMethods.cash && !nextPaymentMethods.card && !nextPaymentMethods.wallet) {
        throw new ValidationError('At least one payment method must remain enabled.');
      }

      const now = new Date();

      if (input.canteenOpen !== undefined) {
        await tx
          .insert(appSettings)
          .values({
            key: 'canteen_open',
            value: nextCanteenOpen,
            updatedBy: actorUserId,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: {
              value: nextCanteenOpen,
              updatedBy: actorUserId,
              updatedAt: now,
            },
          });
      }

      if (input.paymentMethods !== undefined) {
        await tx
          .insert(appSettings)
          .values({
            key: 'payment_methods',
            value: nextPaymentMethods,
            updatedBy: actorUserId,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: {
              value: nextPaymentMethods,
              updatedBy: actorUserId,
              updatedAt: now,
            },
          });
      }

      const nextCurrencyEn = trimmedCurrencyEn ?? current.currencySymbol;
      const nextCurrencyAr = trimmedCurrencyAr ?? current.currencySymbolAr;
      if (hasCurrencyEn || hasCurrencyAr) {
        await tx
          .insert(translations)
          .values({
            key: 'currency_symbol',
            en: nextCurrencyEn,
            ar: nextCurrencyAr,
            extraLanguages: {},
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: translations.key,
            set: {
              en: nextCurrencyEn,
              ar: nextCurrencyAr,
              updatedAt: now,
            },
          });
      }

      const nextCatalogVersion = await this.bumpCatalogVersion(tx, actorUserId);

      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'settings.updated',
        entityType: 'app_settings',
        entityId: 'global',
        metadata: {
          canteenOpen: nextCanteenOpen,
          paymentMethods: nextPaymentMethods,
          currencySymbol: nextCurrencyEn,
          currencySymbolAr: nextCurrencyAr,
          catalogVersion: nextCatalogVersion,
        },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return {
        canteenOpen: nextCanteenOpen,
        paymentMethods: nextPaymentMethods,
        currencySymbol: nextCurrencyEn,
        currencySymbolAr: nextCurrencyAr,
        catalogVersion: nextCatalogVersion,
      };
    });

    this.eventBus.emit('settings.changed', {
      canteenOpen: updatedSettings.canteenOpen,
      paymentMethods: updatedSettings.paymentMethods,
      currencySymbol: updatedSettings.currencySymbol,
      changed: {
        canteenOpen: input.canteenOpen !== undefined,
        paymentMethods: input.paymentMethods !== undefined,
        currencySymbol: hasCurrencyEn || hasCurrencyAr,
      },
    });
    this.eventBus.emit('catalog.version_changed', {
      version: updatedSettings.catalogVersion,
      reason: 'settings_updated',
    });

    return updatedSettings;
  }
}
