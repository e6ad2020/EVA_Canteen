import crypto from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import {
  appSettings,
  bundleItems,
  bundles,
  categories,
  products,
  translations,
  users,
  walletTransactions,
} from '../../src/infra/db/schema/index.js';
import { seedDatabase } from '../../src/infra/db/seed.js';

const databaseUrl = process.env.DATABASE_URL ?? '';

describe.runIf(Boolean(databaseUrl))('PostgreSQL schema, migrations, constraints & seed', () => {
  let pool: pg.Pool;
  let db: DbClient;

  beforeAll(async () => {
    pool = createDbPool(databaseUrl);
    db = createDbClient(pool);
    await runMigrations(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('pings PostgreSQL and exposes required analytics, pagination, KDS, and uniqueness indexes', async () => {
    const pingResult = await pingDatabase(pool);
    expect(pingResult.status).toBe('up');
    expect(pingResult.latencyMs).toBeGreaterThanOrEqual(0);

    const indexResult = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const indexNames = new Set(indexResult.rows.map((row) => row.indexname));

    expect(indexNames.has('idx_orders_created_at')).toBe(true);
    expect(indexNames.has('idx_orders_user_created_desc')).toBe(true);
    expect(indexNames.has('idx_orders_status_created_desc')).toBe(true);
    expect(indexNames.has('uq_users_email_lower')).toBe(true);
    expect(indexNames.has('uq_idempotency_scope_actor_key')).toBe(true);
    expect(indexNames.has('idx_wallet_tx_user_created_desc')).toBe(true);
  });

  it('runs seedDatabase idempotently and populates demo catalog, RBAC users, settings, and i18n', async () => {
    const readRowCounts = async (): Promise<{
      users: number;
      categories: number;
      products: number;
      bundles: number;
      bundleItems: number;
      settings: number;
      translations: number;
      walletTransactions: number;
    }> => {
      const [
        userCount,
        categoryCount,
        productCount,
        bundleCount,
        bundleItemCount,
        settingCount,
        translationCount,
        walletTxCount,
      ] = await Promise.all([
        db.select({ value: count() }).from(users),
        db.select({ value: count() }).from(categories),
        db.select({ value: count() }).from(products),
        db.select({ value: count() }).from(bundles),
        db.select({ value: count() }).from(bundleItems),
        db.select({ value: count() }).from(appSettings),
        db.select({ value: count() }).from(translations),
        db.select({ value: count() }).from(walletTransactions),
      ]);

      return {
        users: userCount[0]?.value ?? 0,
        categories: categoryCount[0]?.value ?? 0,
        products: productCount[0]?.value ?? 0,
        bundles: bundleCount[0]?.value ?? 0,
        bundleItems: bundleItemCount[0]?.value ?? 0,
        settings: settingCount[0]?.value ?? 0,
        translations: translationCount[0]?.value ?? 0,
        walletTransactions: walletTxCount[0]?.value ?? 0,
      };
    };

    const beforeFirstSeed = await readRowCounts();
    const startedEmpty =
      beforeFirstSeed.users === 0 &&
      beforeFirstSeed.categories === 0 &&
      beforeFirstSeed.products === 0 &&
      beforeFirstSeed.bundles === 0 &&
      beforeFirstSeed.bundleItems === 0 &&
      beforeFirstSeed.settings === 0 &&
      beforeFirstSeed.translations === 0 &&
      beforeFirstSeed.walletTransactions === 0;

    const firstSummary = await seedDatabase(db, { nodeEnv: 'development' });

    if (startedEmpty) {
      expect(firstSummary).toEqual({
        usersInserted: 4,
        categoriesInserted: 4,
        productsInserted: 16,
        bundlesInserted: 5,
        bundleItemsInserted: 13,
        settingsInserted: 3,
        translationsInserted: 48,
        walletTransactionsInserted: 2,
      });
    }

    const afterFirstSeed = await readRowCounts();
    expect(afterFirstSeed.users).toBeGreaterThanOrEqual(4);
    expect(afterFirstSeed.categories).toBeGreaterThanOrEqual(4);
    expect(afterFirstSeed.products).toBeGreaterThanOrEqual(16);
    expect(afterFirstSeed.bundles).toBeGreaterThanOrEqual(5);
    expect(afterFirstSeed.bundleItems).toBeGreaterThanOrEqual(13);
    expect(afterFirstSeed.settings).toBeGreaterThanOrEqual(3);
    expect(afterFirstSeed.translations).toBeGreaterThanOrEqual(48);
    expect(afterFirstSeed.walletTransactions).toBeGreaterThanOrEqual(2);

    const [studentRow] = await db.select().from(users).where(eq(users.email, 'student@eva.edu'));
    expect(studentRow?.role).toBe('student');
    expect(studentRow?.balanceMinor).toBe(20_000);

    const [pizzaRow] = await db.select().from(products).where(eq(products.slug, 'pizza'));
    expect(pizzaRow?.isUnlimited).toBe(true);
    expect(pizzaRow?.priceMinor).toBe(7_000);

    const [croissantRow] = await db.select().from(products).where(eq(products.slug, 'croissant'));
    expect(croissantRow?.isUnlimited).toBe(false);
    expect(croissantRow?.quantity).toBe(4);

    const secondSummary = await seedDatabase(db, { nodeEnv: 'development' });
    expect(secondSummary).toEqual({
      usersInserted: 0,
      categoriesInserted: 0,
      productsInserted: 0,
      bundlesInserted: 0,
      bundleItemsInserted: 0,
      settingsInserted: 0,
      translationsInserted: 0,
      walletTransactionsInserted: 0,
    });

    const afterSecondSeed = await readRowCounts();
    expect(afterSecondSeed).toEqual(afterFirstSeed);
  });

  it('enforces database CHECK and UNIQUE constraints across users, products, bundles, orders, and wallet', async () => {
    await seedDatabase(db, { nodeEnv: 'development' });

    const [student] = await db.select().from(users).where(eq(users.email, 'student@eva.edu'));
    expect(student).toBeDefined();

    if (!student) {
      throw new Error('Expected seeded student@eva.edu user to exist');
    }

    // Users constraints
    await expect(
      pool.query(`INSERT INTO users (email, password_hash, balance_minor) VALUES ($1, $2, $3)`, [
        'negbalance@eva.edu',
        'hash',
        -1,
      ]),
    ).rejects.toThrow();

    await expect(
      pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, $2)`, [
        'UpperCase@eva.edu',
        'hash',
      ]),
    ).rejects.toThrow();

    await expect(
      pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, $2)`, [
        'student@eva.edu',
        'hash',
      ]),
    ).rejects.toThrow();

    await expect(
      pool.query(`INSERT INTO users (email, password_hash, profile_pic) VALUES ($1, $2, $3)`, [
        'badpic@eva.edu',
        'hash',
        'pic99',
      ]),
    ).rejects.toThrow();

    // Products constraints
    await expect(
      pool.query(
        `INSERT INTO products (slug, name_key, description_key, price_minor, quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        ['neg-price', 'k1', 'k2', -100, 1],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO products (slug, name_key, description_key, price_minor, quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        ['neg-qty', 'k1', 'k2', 100, -1],
      ),
    ).rejects.toThrow();

    // Bundles constraints
    await expect(
      pool.query(
        `INSERT INTO bundles (slug, name_key, description_key, discount_percent, is_suggestion)
         VALUES ($1, $2, $3, $4, $5)`,
        ['bad-suggestion', 'k1', 'k2', 10, true],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO bundles (slug, name_key, description_key, discount_percent, is_suggestion)
         VALUES ($1, $2, $3, $4, $5)`,
        ['bad-discount', 'k1', 'k2', 96, false],
      ),
    ).rejects.toThrow();

    // Orders constraints
    await expect(
      pool.query(
        `INSERT INTO orders (
           order_number, pickup_sequence, business_date, user_id,
           subtotal_minor, discount_minor, total_amount_minor, payment_method
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ['#99999999-99', 99, '2026-12-15', student.id, 5000, 500, 5000, 'wallet'],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO orders (
           order_number, pickup_sequence, business_date, user_id,
           subtotal_minor, discount_minor, total_amount_minor, payment_method
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ['#20261215-00', 0, '2026-12-15', student.id, 5000, 0, 5000, 'cash'],
      ),
    ).rejects.toThrow();

    const tempOrderId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO orders (
         id, order_number, pickup_sequence, business_date, user_id,
         subtotal_minor, discount_minor, total_amount_minor, payment_method
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        tempOrderId,
        `#test-${tempOrderId.slice(0, 8)}`,
        1,
        '2026-12-15',
        student.id,
        5000,
        0,
        5000,
        'cash',
      ],
    );

    try {
      await expect(
        pool.query(
          `INSERT INTO order_items (
             order_id, product_slug_snapshot, name_key_snapshot,
             quantity, unit_price_minor, is_discount
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [tempOrderId, 'pizza', 'item_name_pizza', 0, 7000, false],
        ),
      ).rejects.toThrow();

      await expect(
        pool.query(
          `INSERT INTO order_items (
             order_id, product_slug_snapshot, name_key_snapshot,
             quantity, unit_price_minor, is_discount
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [tempOrderId, 'pizza', 'item_name_pizza', 1, -500, false],
        ),
      ).rejects.toThrow();

      await expect(
        pool.query(
          `INSERT INTO order_items (
             order_id, product_slug_snapshot, name_key_snapshot,
             quantity, unit_price_minor, is_discount
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [tempOrderId, 'bundle-discount', 'bundle_name', 1, 500, true],
        ),
      ).rejects.toThrow();
    } finally {
      await pool.query(`DELETE FROM orders WHERE id = $1`, [tempOrderId]);
    }

    // Wallet transactions constraints
    await expect(
      pool.query(
        `INSERT INTO wallet_transactions (user_id, delta_minor, balance_after_minor, reason, actor_type)
         VALUES ($1, $2, $3, $4, $5)`,
        [student.id, -500, -1, 'invalid balance', 'system'],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO wallet_transactions (user_id, delta_minor, balance_after_minor, reason, actor_type)
         VALUES ($1, $2, $3, $4, $5)`,
        [student.id, 500, 20500, 'invalid actor', 'hacker'],
      ),
    ).rejects.toThrow();
  });
});
