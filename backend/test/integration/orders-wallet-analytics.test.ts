import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import {
  auditLogs,
  bundles,
  devicePushTokens,
  idempotencyKeys,
  orders,
  products,
  users,
} from '../../src/infra/db/schema/index.js';
import { seedDatabase } from '../../src/infra/db/seed.js';
import type {
  MulticastPushMessage,
  NotificationPort,
} from '../../src/infra/push/notification.port.js';
import { hashScryptPassword } from '../../src/shared/security/password.js';
import { getCurrentYearMonthInTimeZone } from '../../src/shared/time.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
const TEST_ACCESS_SECRET = 'orders-integration-access-secret-over-32-chars';
const TEST_REFRESH_SECRET = 'orders-integration-refresh-secret-over-32-chars';

function createTestEnv(): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: process.env.DATABASE_SSL ?? 'disable',
    JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
    CANTEEN_TIMEZONE: 'Africa/Cairo',
    ENABLE_SWAGGER: 'true',
  });
}

describe.runIf(Boolean(databaseUrl))(
  'Orders, wallet, concurrency, analytics & push integration',
  () => {
    let pool: pg.Pool;
    let db: DbClient;
    let app: FastifyInstance;

    const sentPushCalls: MulticastPushMessage[] = [];
    const mockNotificationPort: NotificationPort = {
      enabled: true,
      sendMulticast: vi.fn((msg: MulticastPushMessage) => {
        sentPushCalls.push(msg);
        const stale = msg.tokens.filter((t) => t.includes('stale'));
        return Promise.resolve({
          sent: msg.tokens.length - stale.length,
          failed: stale.length,
          invalidTokens: stale,
        });
      }),
    };

    let studentToken = '';
    let studentId = '';
    let studentEmail = '';
    let secondStudentToken = '';
    let secondStudentId = '';
    let staffToken = '';
    let adminToken = '';

    const createdUserIds: string[] = [];
    const createdProductIds: string[] = [];
    const createdBundleIds: string[] = [];
    const createdOrderIds: string[] = [];
    const createdIdempotencyKeys: string[] = [];

    async function createAndLogin(params: {
      role: 'student' | 'staff' | 'admin';
      balanceMinor: number;
    }): Promise<{ id: string; email: string; token: string }> {
      const email = `m4-ord-${params.role}-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
      const password = `OrderPass!${params.role}1`;
      const passwordHash = await hashScryptPassword(password);

      const inserted = await db
        .insert(users)
        .values({
          email,
          passwordHash,
          role: params.role,
          balanceMinor: params.balanceMinor,
          isActive: true,
        })
        .returning({ id: users.id });

      const id = inserted[0]?.id;
      if (!id) throw new Error('Failed to create test user');
      createdUserIds.push(id);

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password },
      });
      if (loginRes.statusCode !== 200) throw new Error('Failed login');

      return {
        id,
        email,
        token: loginRes.json<{ tokens: { accessToken: string } }>().tokens.accessToken,
      };
    }

    beforeAll(async () => {
      pool = createDbPool(databaseUrl);
      db = createDbClient(pool);
      await runMigrations(pool);
      await seedDatabase(db, { nodeEnv: 'development' });

      app = await buildApp({
        env: createTestEnv(),
        db,
        notificationPort: mockNotificationPort,
        checkDatabase: () => pingDatabase(pool),
      });

      const student = await createAndLogin({ role: 'student', balanceMinor: 25_000 });
      studentId = student.id;
      studentEmail = student.email;
      studentToken = student.token;

      const student2 = await createAndLogin({ role: 'student', balanceMinor: 10_000 });
      secondStudentId = student2.id;
      secondStudentToken = student2.token;

      staffToken = (await createAndLogin({ role: 'staff', balanceMinor: 0 })).token;
      adminToken = (await createAndLogin({ role: 'admin', balanceMinor: 0 })).token;
    });

    afterAll(async () => {
      if (createdOrderIds.length > 0) {
        await db.delete(orders).where(inArray(orders.id, createdOrderIds));
      }
      if (createdBundleIds.length > 0) {
        await db.delete(bundles).where(inArray(bundles.id, createdBundleIds));
      }
      if (createdProductIds.length > 0) {
        await db.delete(products).where(inArray(products.id, createdProductIds));
      }
      if (createdIdempotencyKeys.length > 0) {
        await db
          .delete(idempotencyKeys)
          .where(inArray(idempotencyKeys.idempotencyKey, createdIdempotencyKeys));
      }
      if (createdUserIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
      await app.close();
      await pool.end();
    });

    async function createTestProduct(opts: {
      priceMinor: number;
      quantity: number;
      isUnlimited?: boolean;
    }): Promise<string> {
      const suffix = crypto.randomUUID().slice(0, 8);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/products',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          slug: `m4item-${suffix}`,
          nameKey: 'item_name_pizza',
          descriptionKey: 'item_desc_pizza',
          priceMinor: opts.priceMinor,
          quantity: opts.quantity,
          isUnlimited: opts.isUnlimited ?? false,
          displayOrder: 50,
        },
      });
      expect(res.statusCode).toBe(201);
      const id = res.json<{ product: { id: string } }>().product.id;
      createdProductIds.push(id);
      return id;
    }

    it('blocks unauthenticated wallet impersonation, strips spoofed guest user payloads, and quotes server pricing', async () => {
      const prodId = await createTestProduct({ priceMinor: 5000, quantity: 20 });

      const quoteRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders/quote',
        payload: { items: [{ productId: prodId, quantity: 2 }] },
      });
      expect(quoteRes.statusCode).toBe(200);
      expect(quoteRes.json<{ quote: { totalAmountMinor: number } }>().quote.totalAmountMinor).toBe(
        10_000,
      );

      const idemWalletKey = `wallet-spoof-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(idemWalletKey);
      const spoofWalletRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': idemWalletKey },
        payload: {
          items: [{ productId: prodId, quantity: 1 }],
          paymentMethod: 'wallet',
          user: { email: studentEmail },
        },
      });
      expect(spoofWalletRes.statusCode).toBe(401);
      expect(spoofWalletRes.json<{ error: { code: string } }>().error.code).toBe(
        'WALLET_AUTH_REQUIRED',
      );

      // Student wallet balance remained 25000
      const walletAfterSpoof = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet/me',
        headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(
        walletAfterSpoof.json<{ wallet: { balanceMinor: number } }>().wallet.balanceMinor,
      ).toBe(25_000);

      // Unauthenticated cash checkout ignores spoofed `user.email` and creates guest order (`userId: null`)
      const guestKey = `guest-cash-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(guestKey);
      const guestOrderRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': guestKey },
        payload: {
          items: [{ productId: prodId, quantity: 1 }],
          paymentMethod: 'cash',
          user: { email: studentEmail },
        },
      });
      expect(guestOrderRes.statusCode).toBe(201);
      const guestOrder = guestOrderRes.json<{
        order: { id: string; userId: string | null; userEmail: string | null; orderNumber: string };
      }>().order;
      createdOrderIds.push(guestOrder.id);
      expect(guestOrder.userId).toBeNull();
      expect(guestOrder.userEmail).toBeNull();
      expect(guestOrder.orderNumber).toMatch(/^ORD-\d{6}-\d{3,}$/);
    });

    it('honors Idempotency-Key replays and rejects conflicting payloads with 409', async () => {
      const prodId = await createTestProduct({ priceMinor: 4000, quantity: 10 });
      const otherProdId = await createTestProduct({ priceMinor: 3000, quantity: 10 });

      const missingKeyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: {
          items: [{ productId: prodId, quantity: 1 }],
          paymentMethod: 'wallet',
        },
      });
      expect(missingKeyRes.statusCode).toBe(400);
      expect(missingKeyRes.json<{ error: { code: string } }>().error.code).toBe(
        'MISSING_IDEMPOTENCY_KEY',
      );

      const key = `order-idem-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(key);

      const firstRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          authorization: `Bearer ${studentToken}`,
          'idempotency-key': key,
        },
        payload: {
          items: [{ productId: prodId, quantity: 1 }],
          paymentMethod: 'wallet',
        },
      });
      expect(firstRes.statusCode).toBe(201);
      const firstBody = firstRes.json<{ order: { id: string }; walletBalanceMinor: number }>();
      createdOrderIds.push(firstBody.order.id);
      expect(firstBody.walletBalanceMinor).toBe(21_000);

      // Replay same key + same payload -> returns cached order without re-debiting stock or wallet
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          authorization: `Bearer ${studentToken}`,
          'idempotency-key': key,
        },
        payload: {
          items: [{ productId: prodId, quantity: 1 }],
          paymentMethod: 'wallet',
        },
      });
      expect(replayRes.statusCode).toBe(201);
      expect(replayRes.headers['idempotency-replayed']).toBe('true');
      expect(replayRes.json<{ order: { id: string } }>().order.id).toBe(firstBody.order.id);

      const [prodRow] = await db.select().from(products).where(eq(products.id, prodId));
      expect(prodRow?.quantity).toBe(9);

      // Same key with different payload -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          authorization: `Bearer ${studentToken}`,
          'idempotency-key': key,
        },
        payload: {
          items: [{ productId: otherProdId, quantity: 1 }],
          paymentMethod: 'wallet',
        },
      });
      expect(conflictRes.statusCode).toBe(409);
      expect(conflictRes.json<{ error: { code: string } }>().error.code).toBe(
        'IDEMPOTENCY_KEY_CONFLICT',
      );
    });

    it('prevents parallel last-item overselling and parallel wallet overdrafts under row locks', async () => {
      const lastItemProdId = await createTestProduct({ priceMinor: 2500, quantity: 1 });

      // 5 concurrent buyers race for 1 remaining unit
      const stockRaceKeys = Array.from({ length: 5 }, () => `race-stock-${crypto.randomUUID()}`);
      createdIdempotencyKeys.push(...stockRaceKeys);

      const stockResults = await Promise.all(
        stockRaceKeys.map((key) =>
          app.inject({
            method: 'POST',
            url: '/api/v1/orders',
            headers: { 'idempotency-key': key },
            payload: {
              items: [{ productId: lastItemProdId, quantity: 1 }],
              paymentMethod: 'cash',
            },
          }),
        ),
      );

      const stockSuccesses = stockResults.filter((r) => r.statusCode === 201);
      const stockFailures = stockResults.filter((r) => r.statusCode === 409);
      for (const s of stockSuccesses) {
        createdOrderIds.push(s.json<{ order: { id: string } }>().order.id);
      }

      expect(stockSuccesses).toHaveLength(1);
      expect(stockFailures).toHaveLength(4);
      for (const fail of stockFailures) {
        expect(fail.json<{ error: { code: string } }>().error.code).toBe('INSUFFICIENT_STOCK');
      }

      const [afterStockRow] = await db
        .select()
        .from(products)
        .where(eq(products.id, lastItemProdId));
      expect(afterStockRow?.quantity).toBe(0);

      // 3 concurrent wallet orders of 7000 minor for student2 (balanceMinor = 10000) -> only 1 succeeds
      const expensiveUnlimitedProdId = await createTestProduct({
        priceMinor: 7000,
        quantity: 0,
        isUnlimited: true,
      });
      const walletRaceKeys = Array.from({ length: 3 }, () => `race-wallet-${crypto.randomUUID()}`);
      createdIdempotencyKeys.push(...walletRaceKeys);

      const walletResults = await Promise.all(
        walletRaceKeys.map((key) =>
          app.inject({
            method: 'POST',
            url: '/api/v1/orders',
            headers: {
              authorization: `Bearer ${secondStudentToken}`,
              'idempotency-key': key,
            },
            payload: {
              items: [{ productId: expensiveUnlimitedProdId, quantity: 1 }],
              paymentMethod: 'wallet',
            },
          }),
        ),
      );

      const walletSuccesses = walletResults.filter((r) => r.statusCode === 201);
      const walletFailures = walletResults.filter((r) => r.statusCode === 422);
      for (const s of walletSuccesses) {
        createdOrderIds.push(s.json<{ order: { id: string } }>().order.id);
      }

      expect(walletSuccesses).toHaveLength(1);
      expect(walletFailures).toHaveLength(2);

      const [student2After] = await db.select().from(users).where(eq(users.id, secondStudentId));
      expect(student2After?.balanceMinor).toBe(3000);
    });

    it('enforces order cancellation/refund, KDS transitions, ready push dispatch & stale token pruning', async () => {
      const finiteProdId = await createTestProduct({ priceMinor: 3000, quantity: 6 });
      const unlimitedProdId = await createTestProduct({
        priceMinor: 2000,
        quantity: 0,
        isUnlimited: true,
      });

      // Register valid EN token + stale AR token for student
      await app.inject({
        method: 'POST',
        url: '/api/v1/push-tokens',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { token: 'fcm-en-valid-token-1234567890', platform: 'android', locale: 'en' },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/push-tokens',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { token: 'fcm-ar-stale-token-1234567890', platform: 'ios', locale: 'ar' },
      });

      // Place order #1 (to be cancelled by student while pending)
      const cancelKey = `cancel-self-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(cancelKey);
      const order1Res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          authorization: `Bearer ${studentToken}`,
          'idempotency-key': cancelKey,
        },
        payload: {
          items: [
            { productId: finiteProdId, quantity: 2 },
            { productId: unlimitedProdId, quantity: 1 },
          ],
          paymentMethod: 'wallet',
        },
      });
      expect(order1Res.statusCode).toBe(201);
      const order1 = order1Res.json<{ order: { id: string; totalAmountMinor: number } }>().order;
      createdOrderIds.push(order1.id);
      expect(order1.totalAmountMinor).toBe(8000);

      // Another student cannot cancel student1's order
      const otherStudentCancel = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order1.id}/cancel`,
        headers: { authorization: `Bearer ${secondStudentToken}` },
        payload: { reason: 'Not my order' },
      });
      expect(otherStudentCancel.statusCode).toBe(403);

      // Student cancels own pending order -> finite stock 4->6, unlimited stays 0, wallet refunded +8000
      const [walletBeforeCancel] = await db.select().from(users).where(eq(users.id, studentId));
      const selfCancelRes = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order1.id}/cancel`,
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { reason: 'Changed my mind' },
      });
      expect(selfCancelRes.statusCode).toBe(200);
      expect(selfCancelRes.json<{ order: { status: string } }>().order.status).toBe('cancelled');

      const [finiteAfterCancel] = await db
        .select()
        .from(products)
        .where(eq(products.id, finiteProdId));
      expect(finiteAfterCancel?.quantity).toBe(6);

      const [unlimitedAfterCancel] = await db
        .select()
        .from(products)
        .where(eq(products.id, unlimitedProdId));
      expect(unlimitedAfterCancel?.quantity).toBe(0);
      expect(unlimitedAfterCancel?.isUnlimited).toBe(true);

      const [walletAfterCancel] = await db.select().from(users).where(eq(users.id, studentId));
      expect(walletAfterCancel?.balanceMinor).toBe((walletBeforeCancel?.balanceMinor ?? 0) + 8000);

      // Place order #2 -> pending -> preparing -> ready (triggers FCM once + prunes stale token) -> delivered
      const deliverKey = `deliver-order-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(deliverKey);
      const order2Res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          authorization: `Bearer ${studentToken}`,
          'idempotency-key': deliverKey,
        },
        payload: {
          items: [{ productId: finiteProdId, quantity: 1 }],
          paymentMethod: 'wallet',
        },
      });
      expect(order2Res.statusCode).toBe(201);
      const order2Id = order2Res.json<{ order: { id: string } }>().order.id;
      createdOrderIds.push(order2Id);

      // Invalid pending -> delivered and pending -> ready jumps rejected (409)
      const invalidJump = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'delivered' },
      });
      expect(invalidJump.statusCode).toBe(409);

      const invalidReadyJump = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'ready' },
      });
      expect(invalidReadyJump.statusCode).toBe(409);

      // Move to preparing
      const prepRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'preparing' },
      });
      expect(prepRes.statusCode).toBe(200);

      // Invalid preparing -> delivered jump rejected (409)
      const invalidPrepDeliver = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'delivered' },
      });
      expect(invalidPrepDeliver.statusCode).toBe(409);

      // Student blocked from cancelling preparing order (403)
      const cancelPrepRes = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order2Id}/cancel`,
        headers: { authorization: `Bearer ${studentToken}` },
        payload: {},
      });
      expect(cancelPrepRes.statusCode).toBe(403);
      expect(cancelPrepRes.json<{ error: { code: string } }>().error.code).toBe(
        'CANNOT_CANCEL_PREPARING_ORDER',
      );

      // Move to ready -> triggers push notifications for EN + AR & prunes stale AR token
      sentPushCalls.length = 0;
      const readyRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'ready' },
      });
      expect(readyRes.statusCode).toBe(200);
      expect(
        readyRes.json<{ order: { readyNotifiedAt: string | null } }>().order.readyNotifiedAt,
      ).not.toBeNull();
      expect(sentPushCalls).toHaveLength(2);

      // Student blocked from cancelling ready order (403)
      const cancelReadyRes = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order2Id}/cancel`,
        headers: { authorization: `Bearer ${studentToken}` },
        payload: {},
      });
      expect(cancelReadyRes.statusCode).toBe(403);
      expect(cancelReadyRes.json<{ error: { code: string } }>().error.code).toBe(
        'CANNOT_CANCEL_PREPARING_ORDER',
      );

      // Move ready -> delivered -> completes pickup without sending duplicate push notification
      const deliverRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order2Id}/status`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { status: 'delivered' },
      });
      expect(deliverRes.statusCode).toBe(200);
      expect(deliverRes.json<{ order: { status: string } }>().order.status).toBe('delivered');
      expect(sentPushCalls).toHaveLength(2);

      // Stale token was pruned; valid token still registered
      const remainingTokens = await db
        .select()
        .from(devicePushTokens)
        .where(eq(devicePushTokens.userId, studentId));
      expect(remainingTokens.map((t) => t.token)).toEqual(['fcm-en-valid-token-1234567890']);

      // Unregister valid token
      const delTokenRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/push-tokens',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { token: 'fcm-en-valid-token-1234567890' },
      });
      expect(delTokenRes.statusCode).toBe(200);
      expect(delTokenRes.json<{ deleted: boolean }>().deleted).toBe(true);
    });

    it('supports student wallet history pagination, admin over-deduction rejection, and SARGable analytics', async () => {
      // Admin over-deduction on secondStudent (balanceMinor = 3000) must fail with 422, not clamp to 0
      const overDeductKey = `over-deduct-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(overDeductKey);
      const overDeductRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/wallets/${secondStudentId}/adjust`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'idempotency-key': overDeductKey,
        },
        payload: { mode: 'deduct', amountMinor: 5000, reason: 'Excess debit test' },
      });
      expect(overDeductRes.statusCode).toBe(422);
      expect(overDeductRes.json<{ error: { code: string } }>().error.code).toBe(
        'INSUFFICIENT_BALANCE',
      );

      // Idempotent credit adjustment
      const creditKey = `credit-idem-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(creditKey);
      const creditRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/wallets/${secondStudentId}/adjust`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'idempotency-key': creditKey,
        },
        payload: { mode: 'credit', amountMinor: 2000, reason: 'Parent top-up' },
      });
      expect(creditRes.statusCode).toBe(200);
      expect(creditRes.json<{ user: { balanceMinor: number } }>().user.balanceMinor).toBe(5000);

      // Replay same credit key -> does NOT double credit
      const replayCreditRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/wallets/${secondStudentId}/adjust`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'idempotency-key': creditKey,
        },
        payload: { mode: 'credit', amountMinor: 2000, reason: 'Parent top-up' },
      });
      expect(replayCreditRes.statusCode).toBe(200);
      expect(replayCreditRes.headers['idempotency-replayed']).toBe('true');
      expect(replayCreditRes.json<{ user: { balanceMinor: number } }>().user.balanceMinor).toBe(
        5000,
      );

      // Student wallet transaction pagination
      const txPage1 = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet/me/transactions?limit=1',
        headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(txPage1.statusCode).toBe(200);
      const page1Body = txPage1.json<{
        data: Array<{ id: string }>;
        meta: { hasMore: boolean; nextCursor: string | null };
      }>();
      expect(page1Body.data).toHaveLength(1);
      expect(page1Body.meta.hasMore).toBe(true);

      // Student & Admin order list pagination
      const myOrdersRes = await app.inject({
        method: 'GET',
        url: '/api/v1/orders/me?limit=2',
        headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(myOrdersRes.statusCode).toBe(200);
      expect(
        myOrdersRes.json<{ data: Array<{ id: string }> }>().data.length,
      ).toBeGreaterThanOrEqual(1);

      const kdsOrdersRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/orders?limit=5',
        headers: { authorization: `Bearer ${staffToken}` },
      });
      expect(kdsOrdersRes.statusCode).toBe(200);

      // Admin wallets search
      const adminWalletsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/wallets?q=${encodeURIComponent(studentEmail)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(adminWalletsRes.statusCode).toBe(200);
      expect(adminWalletsRes.json<{ users: Array<{ id: string }> }>().users[0]?.id).toBe(studentId);

      // Insert an old previous-month order to verify SARGable monthly bounds exclude it cleanly
      const currentYm = getCurrentYearMonthInTimeZone('Africa/Cairo');
      const prevMonthYear = currentYm.month === 1 ? currentYm.year - 1 : currentYm.year;
      const prevMonth = currentYm.month === 1 ? 12 : currentYm.month - 1;
      const prevDateStr = `${String(prevMonthYear)}-${String(prevMonth).padStart(2, '0')}-15`;
      const [oldOrderRow] = await db
        .insert(orders)
        .values({
          orderNumber: `ORD-${String(prevMonthYear).slice(-2)}${String(prevMonth).padStart(2, '0')}15-999`,
          pickupSequence: 999,
          businessDate: prevDateStr,
          userId: null,
          subtotalMinor: 12_300,
          discountMinor: 0,
          totalAmountMinor: 12_300,
          status: 'delivered',
          paymentMethod: 'cash',
          createdAt: new Date(Date.UTC(prevMonthYear, prevMonth - 1, 15, 10, 0, 0)),
          updatedAt: new Date(Date.UTC(prevMonthYear, prevMonth - 1, 15, 10, 0, 0)),
        })
        .returning({ id: orders.id });
      if (oldOrderRow) createdOrderIds.push(oldOrderRow.id);

      const analyticsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/analytics?year=${String(currentYm.year)}&month=${String(currentYm.month)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(analyticsRes.statusCode).toBe(200);
      const analytics = analyticsRes.json<{
        totalOrders: number;
        totalRevenueMinor: number;
        ordersByStatus: { ready: number; cancelled: number; delivered: number };
        lowStockProducts: Array<{ slug: string; quantity: number }>;
      }>();

      // Cancelled orders excluded from totalOrders/revenue, but still counted in ordersByStatus.cancelled
      expect(analytics.ordersByStatus.cancelled).toBeGreaterThanOrEqual(1);
      expect(analytics.ordersByStatus.ready).toBeGreaterThanOrEqual(0);
      expect(analytics.ordersByStatus.delivered).toBeGreaterThanOrEqual(1);
      expect(analytics.totalRevenueMinor).toBeGreaterThan(0);
      expect(analytics.lowStockProducts.some((p) => p.quantity <= 5)).toBe(true);

      const prevAnalyticsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/analytics?year=${String(prevMonthYear)}&month=${String(prevMonth)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(prevAnalyticsRes.statusCode).toBe(200);
      const prevAnalytics = prevAnalyticsRes.json<{
        totalOrders: number;
        totalRevenueMinor: number;
      }>();
      expect(prevAnalytics.totalOrders).toBe(1);
      expect(prevAnalytics.totalRevenueMinor).toBe(12_300);

      // OpenAPI 3.1 exposes all M4 routes
      const specRes = await app.inject({ method: 'GET', url: '/docs/json' });
      expect(specRes.statusCode).toBe(200);
      const spec = specRes.json<{ openapi: string; paths: Record<string, unknown> }>();
      expect(spec.openapi).toBe('3.1.0');
      expect(spec.paths['/api/v1/bootstrap']).toBeDefined();
      expect(spec.paths['/api/v1/orders']).toBeDefined();
      expect(spec.paths['/api/v1/orders/quote']).toBeDefined();
      expect(spec.paths['/api/v1/orders/me']).toBeDefined();
      expect(spec.paths['/api/v1/orders/{id}/cancel']).toBeDefined();
      expect(spec.paths['/api/v1/admin/orders']).toBeDefined();
      expect(spec.paths['/api/v1/admin/orders/{id}/status']).toBeDefined();
      expect(spec.paths['/api/v1/wallet/me']).toBeDefined();
      expect(spec.paths['/api/v1/wallet/me/transactions']).toBeDefined();
      expect(spec.paths['/api/v1/admin/wallets']).toBeDefined();
      expect(spec.paths['/api/v1/admin/wallets/{userId}/adjust']).toBeDefined();
      expect(spec.paths['/api/v1/admin/analytics']).toBeDefined();
      expect(spec.paths['/api/v1/admin/settings']).toBeDefined();
      expect(spec.paths['/api/v1/push-tokens']).toBeDefined();
    });
  },
);
