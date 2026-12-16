import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import {
  auditLogs,
  idempotencyKeys,
  orders,
  products,
  users,
} from '../../src/infra/db/schema/index.js';
import { seedDatabase } from '../../src/infra/db/seed.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
const TEST_ACCESS_SECRET = 'realtime-integration-access-secret-over-32-chars';
const TEST_REFRESH_SECRET = 'realtime-integration-refresh-secret-over-32-chars';

interface EnvelopeFrame {
  event: string;
  v: number;
  ts: string;
  data: Record<string, unknown>;
}

class WsTestClient {
  public readonly ws: WebSocket;
  private readonly buffer: EnvelopeFrame[] = [];
  private readonly waiters: Array<{
    predicate: (frame: EnvelopeFrame) => boolean;
    resolve: (frame: EnvelopeFrame) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private closedEvent: { code: number; reason: string } | null = null;
  private readonly closeWaiters: Array<(ev: { code: number; reason: string }) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;

    ws.on('message', (raw) => {
      const text = Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw).toString('utf8');
      const frame = JSON.parse(text) as EnvelopeFrame;
      this.dispatchFrame(frame);
    });

    ws.on('close', (code, reasonBuf) => {
      const ev = { code, reason: reasonBuf.toString('utf8') };
      this.closedEvent = ev;

      while (this.waiters.length > 0) {
        const waiter = this.waiters.shift();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.reject(
            new Error(`WebSocket closed (${String(code)}: ${ev.reason}) before expected event`),
          );
        }
      }

      while (this.closeWaiters.length > 0) {
        const resolveClose = this.closeWaiters.shift();
        resolveClose?.(ev);
      }
    });
  }

  static connect(url: string, options?: WebSocket.ClientOptions): Promise<WsTestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, options);
      const client = new WsTestClient(ws);

      const onError = (err: Error) => {
        ws.off('open', onOpen);
        reject(err);
      };
      const onOpen = () => {
        ws.off('error', onError);
        resolve(client);
      };

      ws.once('error', onError);
      ws.once('open', onOpen);
    });
  }

  private dispatchFrame(frame: EnvelopeFrame): void {
    for (let i = 0; i < this.waiters.length; i += 1) {
      const waiter = this.waiters[i];
      if (waiter && waiter.predicate(frame)) {
        this.waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(frame);
        return;
      }
    }
    this.buffer.push(frame);
  }

  sendJson(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  nextEvent(
    predicate: (frame: EnvelopeFrame) => boolean,
    timeoutMs = 4_000,
  ): Promise<EnvelopeFrame> {
    for (let i = 0; i < this.buffer.length; i += 1) {
      const existing = this.buffer[i];
      if (existing && predicate(existing)) {
        this.buffer.splice(i, 1);
        return Promise.resolve(existing);
      }
    }

    if (this.closedEvent) {
      return Promise.reject(
        new Error(`WebSocket already closed (${String(this.closedEvent.code)})`),
      );
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) {
          this.waiters.splice(idx, 1);
        }
        reject(
          new Error(
            `Timed out waiting for WS event after ${String(timeoutMs)}ms. Buffered: ${JSON.stringify(this.buffer.map((b) => b.event))}`,
          ),
        );
      }, timeoutMs);

      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  async pingAndDrain(): Promise<EnvelopeFrame[]> {
    const beforePong: EnvelopeFrame[] = [];
    this.sendJson({ type: 'ping' });

    let pongReceived = false;
    while (!pongReceived) {
      const frame = await this.nextEvent(() => true, 3_000);
      if (frame.event === 'system.pong') {
        pongReceived = true;
      } else {
        beforePong.push(frame);
      }
    }
    return beforePong;
  }

  waitForClose(timeoutMs = 3_000): Promise<{ code: number; reason: string }> {
    if (this.closedEvent) {
      return Promise.resolve(this.closedEvent);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WS close after ${String(timeoutMs)}ms`));
      }, timeoutMs);

      this.closeWaiters.push((ev) => {
        clearTimeout(timer);
        resolve(ev);
      });
    });
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSING || this.ws.readyState === WebSocket.CLOSED) {
      await this.waitForClose().catch(() => undefined);
      return;
    }
    this.ws.close(1000, 'test done');
    await this.waitForClose().catch(() => undefined);
  }
}

function createTestEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: process.env.DATABASE_SSL ?? 'disable',
    JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
    CORS_ORIGINS: 'https://allowed.eva.edu',
    CANTEEN_TIMEZONE: 'Africa/Cairo',
    ENABLE_SWAGGER: 'false',
    ...overrides,
  });
}

function getWsUrl(serverInstance: FastifyInstance, path = '/ws/v1'): string {
  const addr = serverInstance.server.address() as AddressInfo;
  return `ws://127.0.0.1:${String(addr.port)}${path}`;
}

async function expectUpgradeRejected(url: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, origin ? { origin } : undefined);
    ws.once('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 0;
      ws.terminate();
      resolve(status);
    });
    ws.once('open', () => {
      ws.terminate();
      reject(new Error(`Expected upgrade rejection for ${url}, but connection opened`));
    });
    ws.once('error', (err) => {
      // unexpected-response may be followed by error on terminate; ignore after resolve
      if (!err.message.includes('Unexpected server response')) {
        reject(err);
      }
    });
  });
}

describe.runIf(Boolean(databaseUrl))('WebSocket /ws/v1 realtime gateway integration', () => {
  let pool: pg.Pool;
  let db: DbClient;
  let app: FastifyInstance;
  let wsUrl = '';

  const createdUserIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];
  const trackedClients: WsTestClient[] = [];

  async function createAndLoginUser(params: {
    role: 'student' | 'staff' | 'admin';
    balanceMinor: number;
  }): Promise<{ id: string; email: string; password: string; token: string }> {
    const email = `m5-ws-${params.role}-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const password = `WsPass!${params.role}99`;
    const { hashScryptPassword } = await import('../../src/shared/security/password.js');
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
    if (loginRes.statusCode !== 200) {
      throw new Error(`Login failed with status ${String(loginRes.statusCode)}`);
    }

    return {
      id,
      email,
      password,
      token: loginRes.json<{ tokens: { accessToken: string } }>().tokens.accessToken,
    };
  }

  async function createTestProduct(adminToken: string, quantity: number): Promise<string> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug: `ws-item-${suffix}`,
        nameKey: 'item_name_pizza',
        descriptionKey: 'item_desc_pizza',
        priceMinor: 2500,
        quantity,
        isUnlimited: false,
        displayOrder: 0,
      },
    });
    if (res.statusCode !== 201) {
      throw new Error(`Create product failed: ${String(res.statusCode)} ${res.body}`);
    }
    const id = res.json<{ product: { id: string } }>().product.id;
    createdProductIds.push(id);
    return id;
  }

  beforeAll(async () => {
    pool = createDbPool(databaseUrl);
    db = createDbClient(pool);
    await runMigrations(pool);
    await seedDatabase(db, { nodeEnv: 'development' });

    app = await buildApp({
      env: createTestEnv(),
      db,
      checkDatabase: () => pingDatabase(pool),
      realtime: {
        authTimeoutMs: 120,
        rateLimitMaxMessages: 6,
        rateLimitWindowMs: 10_000,
        rateLimitCloseAfterViolations: 2,
      },
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    wsUrl = getWsUrl(app);
  });

  afterAll(async () => {
    for (const c of trackedClients) {
      await c.close();
    }

    if (createdOrderIds.length > 0) {
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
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

  it('enforces upgrade path/origin checks, frame payload limits, push-only rules, and per-socket rate limiting', async () => {
    // Unknown upgrade path -> 404
    expect(await expectUpgradeRejected(getWsUrl(app, '/ws/legacy'))).toBe(404);

    // Disallowed Origin -> 403
    expect(await expectUpgradeRejected(wsUrl, 'https://evil.example.com')).toBe(403);

    // Explicitly allowed CORS Origin -> succeeds
    const originClient = await WsTestClient.connect(wsUrl, { origin: 'https://allowed.eva.edu' });
    trackedClients.push(originClient);
    const connected = await originClient.nextEvent((f) => f.event === 'system.connected');
    expect(connected.v).toBe(1);
    expect(connected.data.authenticated).toBe(false);
    expect(connected.data.rooms).toEqual(['public:catalog']);

    // Waiting past short authTimeoutMs transitions gracefully to public:catalog fallback
    const fallback = await originClient.nextEvent((f) => f.event === 'auth.fallback');
    expect(fallback.data).toEqual({ mode: 'public', rooms: ['public:catalog'] });
    await originClient.close();

    // Reject client mutation attempts (push-only WS) & invalid JSON
    const pushOnlyClient = await WsTestClient.connect(wsUrl);
    trackedClients.push(pushOnlyClient);
    await pushOnlyClient.nextEvent((f) => f.event === 'system.connected');

    pushOnlyClient.sendJson({ type: 'place_order', items: [] });
    const unsupportedErr = await pushOnlyClient.nextEvent((f) => f.event === 'system.error');
    expect(unsupportedErr.data.code).toBe('UNSUPPORTED_MESSAGE_TYPE');

    // Binary frame closes socket with 1003
    const binaryPromise = pushOnlyClient.waitForClose();
    pushOnlyClient.ws.send(Buffer.from([0x01, 0x02, 0x03]), { binary: true });
    expect((await binaryPromise).code).toBe(1003);

    // Oversized frame (>16 KiB) closes socket with 1009
    const bigClient = await WsTestClient.connect(wsUrl);
    trackedClients.push(bigClient);
    await bigClient.nextEvent((f) => f.event === 'system.connected');
    const bigClosePromise = bigClient.waitForClose();
    bigClient.sendJson({ type: 'auth', token: 'a'.repeat(20_000) });
    expect((await bigClosePromise).code).toBe(1009);

    // Per-socket inbound rate limiting -> RATE_LIMITED then 1008 policy close
    const noisyClient = await WsTestClient.connect(wsUrl);
    trackedClients.push(noisyClient);
    await noisyClient.nextEvent((f) => f.event === 'system.connected');

    // Limit is 6 messages, closes on 2nd violation (total 8 pings)
    const noisyClosePromise = noisyClient.waitForClose();
    for (let i = 0; i < 8; i += 1) {
      noisyClient.sendJson({ type: 'ping' });
    }
    const rateLimitedFrame = await noisyClient.nextEvent(
      (f) => f.event === 'system.error' && f.data.code === 'RATE_LIMITED',
    );
    expect(rateLimitedFrame.v).toBe(1);
    expect((await noisyClosePromise).code).toBe(1008);
  });

  it('rejects invalid first-frame tokens and isolates public:catalog, user:{id}, and admin:kds rooms end-to-end across REST mutations', async () => {
    const studentA = await createAndLoginUser({ role: 'student', balanceMinor: 20_000 });
    const studentB = await createAndLoginUser({ role: 'student', balanceMinor: 15_000 });
    const staff = await createAndLoginUser({ role: 'staff', balanceMinor: 0 });
    const admin = await createAndLoginUser({ role: 'admin', balanceMinor: 0 });

    const productId = await createTestProduct(admin.token, 10);

    // Connect 5 sockets: Guest (invalid token test -> public fallback), Student A, Student B, Staff, Admin
    const guestWs = await WsTestClient.connect(wsUrl);
    const studentAWs = await WsTestClient.connect(wsUrl);
    const studentBWs = await WsTestClient.connect(wsUrl);
    const staffWs = await WsTestClient.connect(wsUrl);
    const adminWs = await WsTestClient.connect(wsUrl);
    trackedClients.push(guestWs, studentAWs, studentBWs, staffWs, adminWs);

    await Promise.all([
      guestWs.nextEvent((f) => f.event === 'system.connected'),
      studentAWs.nextEvent((f) => f.event === 'system.connected'),
      studentBWs.nextEvent((f) => f.event === 'system.connected'),
      staffWs.nextEvent((f) => f.event === 'system.connected'),
      adminWs.nextEvent((f) => f.event === 'system.connected'),
    ]);

    // Invalid token receives explicit auth.error and remains in public:catalog only
    guestWs.sendJson({ type: 'auth', token: 'invalid-jwt' });
    const guestAuthErr = await guestWs.nextEvent((f) => f.event === 'auth.error');
    expect(guestAuthErr.data).toMatchObject({
      code: 'INVALID_TOKEN',
      rooms: ['public:catalog'],
    });

    studentAWs.sendJson({ type: 'auth', token: studentA.token });
    studentBWs.sendJson({ type: 'auth', token: studentB.token });
    staffWs.sendJson({ type: 'auth', token: staff.token });
    adminWs.sendJson({ type: 'auth', token: admin.token });

    const [aOk, bOk, sOk, admOk] = await Promise.all([
      studentAWs.nextEvent((f) => f.event === 'auth.ok'),
      studentBWs.nextEvent((f) => f.event === 'auth.ok'),
      staffWs.nextEvent((f) => f.event === 'auth.ok'),
      adminWs.nextEvent((f) => f.event === 'auth.ok'),
    ]);

    expect(aOk.data.rooms).toEqual(['public:catalog', `user:${studentA.id}`]);
    expect(bOk.data.rooms).toEqual(['public:catalog', `user:${studentB.id}`]);
    expect(sOk.data.rooms).toEqual(['admin:kds', 'public:catalog', `user:${staff.id}`]);
    expect(admOk.data.rooms).toEqual(['admin:kds', 'public:catalog', `user:${admin.id}`]);

    // 1. Student A places a wallet order -> REST emits stock, order.created, wallet.balance_changed, kds.order_created
    const orderKey = `m5-ord-${crypto.randomUUID()}`;
    createdIdempotencyKeys.push(orderKey);

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: {
        authorization: `Bearer ${studentA.token}`,
        'idempotency-key': orderKey,
      },
      payload: {
        items: [{ productId, quantity: 2 }],
        paymentMethod: 'wallet',
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const createdOrder = orderRes.json<{ order: { id: string; orderNumber: string } }>().order;
    createdOrderIds.push(createdOrder.id);

    // Every client sees single-item public stock delta
    const stockFrames = await Promise.all([
      guestWs.nextEvent((f) => f.event === 'product.stock_changed'),
      studentAWs.nextEvent((f) => f.event === 'product.stock_changed'),
      studentBWs.nextEvent((f) => f.event === 'product.stock_changed'),
      staffWs.nextEvent((f) => f.event === 'product.stock_changed'),
      adminWs.nextEvent((f) => f.event === 'product.stock_changed'),
    ]);
    for (const frame of stockFrames) {
      expect(frame.v).toBe(1);
      expect(frame.data).toMatchObject({ productId, quantity: 8, isUnlimited: false });
    }

    // Student A receives own order.created + wallet.balance_changed
    const aOrderCreated = await studentAWs.nextEvent((f) => f.event === 'order.created');
    expect(aOrderCreated.data).toMatchObject({
      orderId: createdOrder.id,
      orderNumber: createdOrder.orderNumber,
      status: 'pending',
      paymentMethod: 'wallet',
      totalAmountMinor: 5000,
      totalAmount: 50,
    });
    const aWalletDebit = await studentAWs.nextEvent((f) => f.event === 'wallet.balance_changed');
    expect(aWalletDebit.data).toMatchObject({
      userId: studentA.id,
      balanceMinor: 15_000,
      deltaMinor: -5000,
      actorType: 'order',
    });

    // Staff & Admin receive kds.order_created
    const [staffKdsCreated, adminKdsCreated] = await Promise.all([
      staffWs.nextEvent((f) => f.event === 'kds.order_created'),
      adminWs.nextEvent((f) => f.event === 'kds.order_created'),
    ]);
    expect(staffKdsCreated.data.orderId).toBe(createdOrder.id);
    expect(adminKdsCreated.data.orderId).toBe(createdOrder.id);

    // Guest and Student B MUST NOT receive Student A's order, wallet, or KDS events
    const [guestBeforePong, bBeforePong] = await Promise.all([
      guestWs.pingAndDrain(),
      studentBWs.pingAndDrain(),
    ]);
    expect(guestBeforePong).toEqual([]);
    expect(bBeforePong).toEqual([]);

    // 2. Staff updates order status pending -> preparing
    const prepRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${createdOrder.id}/status`,
      headers: { authorization: `Bearer ${staff.token}` },
      payload: { status: 'preparing' },
    });
    expect(prepRes.statusCode).toBe(200);

    const aStatusFrame = await studentAWs.nextEvent((f) => f.event === 'order.status_changed');
    expect(aStatusFrame.data).toMatchObject({
      orderId: createdOrder.id,
      previousStatus: 'pending',
      status: 'preparing',
    });
    const [staffKdsUpd, adminKdsUpd] = await Promise.all([
      staffWs.nextEvent((f) => f.event === 'kds.order_updated'),
      adminWs.nextEvent((f) => f.event === 'kds.order_updated'),
    ]);
    expect(staffKdsUpd.data.status).toBe('preparing');
    expect(adminKdsUpd.data.status).toBe('preparing');

    expect(await guestWs.pingAndDrain()).toEqual([]);
    expect(await studentBWs.pingAndDrain()).toEqual([]);

    // 3. Admin adjusts Student A wallet -> Student A gets wallet.balance_changed, KDS gets admin.wallet_adjusted
    const adjKey = `m5-adj-${crypto.randomUUID()}`;
    createdIdempotencyKeys.push(adjKey);
    const adjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/wallets/${studentA.id}/adjust`,
      headers: {
        authorization: `Bearer ${admin.token}`,
        'idempotency-key': adjKey,
      },
      payload: { mode: 'credit', amountMinor: 2500, reason: 'WS refund bonus' },
    });
    expect(adjRes.statusCode).toBe(200);

    const aWalletCredit = await studentAWs.nextEvent((f) => f.event === 'wallet.balance_changed');
    expect(aWalletCredit.data).toMatchObject({
      userId: studentA.id,
      balanceMinor: 17_500,
      deltaMinor: 2500,
      actorType: 'admin',
    });
    const [staffWalletAdj, adminWalletAdj] = await Promise.all([
      staffWs.nextEvent((f) => f.event === 'admin.wallet_adjusted'),
      adminWs.nextEvent((f) => f.event === 'admin.wallet_adjusted'),
    ]);
    expect(staffWalletAdj.data.deltaMinor).toBe(2500);
    expect(adminWalletAdj.data.deltaMinor).toBe(2500);

    expect(await studentBWs.pingAndDrain()).toEqual([]);

    // 4. Admin toggles settings -> public:catalog receives canteen.status_changed, payment_methods.changed, catalog.version_changed
    const settingsRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        canteenOpen: false,
        paymentMethods: { cash: true, card: false, wallet: true },
      },
    });
    expect(settingsRes.statusCode).toBe(200);

    const [guestCanteen, guestPay, guestCatalogVer] = await Promise.all([
      guestWs.nextEvent((f) => f.event === 'canteen.status_changed'),
      guestWs.nextEvent((f) => f.event === 'payment_methods.changed'),
      guestWs.nextEvent((f) => f.event === 'catalog.version_changed'),
    ]);
    expect(guestCanteen.data).toEqual({ canteenOpen: false });
    expect(guestPay.data).toEqual({
      paymentMethods: { cash: true, card: false, wallet: true },
    });
    expect(guestCatalogVer.data.reason).toBe('settings_updated');

    // Restore settings so subsequent cancel/order calls succeed
    const restoreRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        canteenOpen: true,
        paymentMethods: { cash: true, card: true, wallet: true },
      },
    });
    expect(restoreRes.statusCode).toBe(200);
    await guestWs.nextEvent(
      (f) => f.event === 'canteen.status_changed' && f.data.canteenOpen === true,
    );

    // 5. Student A cancels a pending wallet order -> restored stock, order.status_changed, wallet refund, kds.order_updated
    const cancelOrderKey = `m5-ord-cancel-${crypto.randomUUID()}`;
    createdIdempotencyKeys.push(cancelOrderKey);
    const secondOrdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: {
        authorization: `Bearer ${studentA.token}`,
        'idempotency-key': cancelOrderKey,
      },
      payload: {
        items: [{ productId, quantity: 3 }],
        paymentMethod: 'wallet',
      },
    });
    expect(secondOrdRes.statusCode).toBe(201);
    const secondOrderId = secondOrdRes.json<{ order: { id: string } }>().order.id;
    createdOrderIds.push(secondOrderId);

    // Drain creation events before cancelling
    await Promise.all([
      studentAWs.nextEvent((f) => f.event === 'order.created' && f.data.orderId === secondOrderId),
      staffWs.nextEvent((f) => f.event === 'kds.order_created' && f.data.orderId === secondOrderId),
      guestWs.nextEvent((f) => f.event === 'product.stock_changed' && f.data.quantity === 5),
    ]);

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${secondOrderId}/cancel`,
      headers: { authorization: `Bearer ${studentA.token}` },
      payload: { reason: 'Changed mind' },
    });
    expect(cancelRes.statusCode).toBe(200);

    const [restoredStock, cancelledStudent, refundWallet, cancelledKds] = await Promise.all([
      guestWs.nextEvent((f) => f.event === 'product.stock_changed' && f.data.quantity === 8),
      studentAWs.nextEvent(
        (f) =>
          f.event === 'order.status_changed' &&
          f.data.orderId === secondOrderId &&
          f.data.status === 'cancelled',
      ),
      studentAWs.nextEvent(
        (f) =>
          f.event === 'wallet.balance_changed' &&
          f.data.actorType === 'refund' &&
          f.data.deltaMinor === 7500,
      ),
      staffWs.nextEvent(
        (f) =>
          f.event === 'kds.order_updated' &&
          f.data.orderId === secondOrderId &&
          f.data.status === 'cancelled',
      ),
    ]);
    expect(restoredStock.data.quantity).toBe(8);
    expect(cancelledStudent.data.status).toBe('cancelled');
    expect(refundWallet.data.balanceMinor).toBe(17_500);
    expect(cancelledKds.data.status).toBe('cancelled');
  });

  it('supports seamless in-place JWT re-auth, revokes rooms on failed re-auth/expiry, and drains with code 1001', async () => {
    const shortApp = await buildApp({
      env: createTestEnv({ JWT_ACCESS_TTL: '2s' }),
      db,
      checkDatabase: () => pingDatabase(pool),
      realtime: {
        authTimeoutMs: 500,
        heartbeatIntervalMs: 25_000,
      },
    });
    await shortApp.listen({ host: '127.0.0.1', port: 0 });
    const shortWsUrl = getWsUrl(shortApp);

    const loginOnShort = async (email: string, password: string): Promise<string> => {
      const res = await shortApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password },
      });
      expect(res.statusCode).toBe(200);
      return res.json<{ tokens: { accessToken: string } }>().tokens.accessToken;
    };

    try {
      const staffUser = await createAndLoginUser({ role: 'staff', balanceMinor: 0 });
      const adminUser = await createAndLoginUser({ role: 'admin', balanceMinor: 0 });
      const productId = await createTestProduct(adminUser.token, 10);

      // 1. In-place re-auth extends session past original token expiry without disconnecting
      const staffToken1 = await loginOnShort(staffUser.email, staffUser.password);
      const staffClient = await WsTestClient.connect(shortWsUrl);
      await staffClient.nextEvent((f) => f.event === 'system.connected');

      staffClient.sendJson({ type: 'auth', token: staffToken1 });
      const firstAuthOk = await staffClient.nextEvent((f) => f.event === 'auth.ok');
      const firstExpiresMs = Date.parse(String(firstAuthOk.data.expiresAt));

      // Wait >1s so JWT `iat`/`exp` advances cleanly by >=1s on re-login, while staffToken1 is still valid
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1_100);
      });
      const staffToken2 = await loginOnShort(staffUser.email, staffUser.password);

      staffClient.sendJson({ type: 'auth', token: staffToken2 });
      const refreshedAuthOk = await staffClient.nextEvent((f) => f.event === 'auth.ok');
      const refreshedExpiresMs = Date.parse(String(refreshedAuthOk.data.expiresAt));
      expect(refreshedExpiresMs).toBeGreaterThanOrEqual(firstExpiresMs);
      expect(refreshedAuthOk.data.rooms).toEqual([
        'admin:kds',
        'public:catalog',
        `user:${staffUser.id}`,
      ]);

      // Wait past staffToken1's original expiry; old timer must NOT fire
      const waitPastToken1 = Math.max(50, firstExpiresMs - Date.now() + 200);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, waitPastToken1);
      });

      const orderKey1 = `m5-reauth-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(orderKey1);
      const orderRes1 = await shortApp.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': orderKey1 },
        payload: { items: [{ productId, quantity: 1 }], paymentMethod: 'cash' },
      });
      expect(orderRes1.statusCode).toBe(201);
      const order1Id = orderRes1.json<{ order: { id: string } }>().order.id;
      createdOrderIds.push(order1Id);

      const kdsAfterRefresh = await staffClient.nextEvent(
        (f) => f.event === 'kds.order_created' && f.data.orderId === order1Id,
      );
      expect(kdsAfterRefresh.data.orderId).toBe(order1Id);

      // 2. Failed re-auth on an authenticated socket immediately revokes elevated rooms
      staffClient.sendJson({ type: 'auth', token: 'corrupt.token.value' });
      const failedReauth = await staffClient.nextEvent((f) => f.event === 'auth.error');
      expect(failedReauth.data).toMatchObject({
        code: 'INVALID_TOKEN',
        rooms: ['public:catalog'],
      });

      const orderKey2 = `m5-revoked-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(orderKey2);
      const orderRes2 = await shortApp.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': orderKey2 },
        payload: { items: [{ productId, quantity: 1 }], paymentMethod: 'cash' },
      });
      expect(orderRes2.statusCode).toBe(201);
      createdOrderIds.push(orderRes2.json<{ order: { id: string } }>().order.id);

      // Socket still receives public:catalog stock delta, NEVER admin:kds
      const stockAfterRevoke = await staffClient.nextEvent(
        (f) => f.event === 'product.stock_changed' && f.data.quantity === 8,
      );
      expect(stockAfterRevoke.data.quantity).toBe(8);
      const extraAfterRevoke = await staffClient.pingAndDrain();
      expect(extraAfterRevoke.filter((f) => f.event === 'kds.order_created')).toEqual([]);

      // 3. Natural token expiry emits auth.expired, revokes admin:kds, and allows same-socket re-auth recovery
      const shortExpiringToken = await loginOnShort(staffUser.email, staffUser.password);
      staffClient.sendJson({ type: 'auth', token: shortExpiringToken });
      await staffClient.nextEvent((f) => f.event === 'auth.ok');

      const expiredFrame = await staffClient.nextEvent((f) => f.event === 'auth.expired', 4_500);
      expect(expiredFrame.data).toMatchObject({
        code: 'TOKEN_EXPIRED',
        rooms: ['public:catalog'],
      });

      const orderKey3 = `m5-expired-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(orderKey3);
      const orderRes3 = await shortApp.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': orderKey3 },
        payload: { items: [{ productId, quantity: 1 }], paymentMethod: 'cash' },
      });
      expect(orderRes3.statusCode).toBe(201);
      createdOrderIds.push(orderRes3.json<{ order: { id: string } }>().order.id);

      await staffClient.nextEvent(
        (f) => f.event === 'product.stock_changed' && f.data.quantity === 7,
      );
      const afterExpiryFrames = await staffClient.pingAndDrain();
      expect(afterExpiryFrames.filter((f) => f.event === 'kds.order_created')).toEqual([]);

      // Recover same socket by sending a fresh valid access token
      const recoveredToken = await loginOnShort(staffUser.email, staffUser.password);
      staffClient.sendJson({ type: 'auth', token: recoveredToken });
      await staffClient.nextEvent((f) => f.event === 'auth.ok');

      const orderKey4 = `m5-recovered-${crypto.randomUUID()}`;
      createdIdempotencyKeys.push(orderKey4);
      const orderRes4 = await shortApp.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'idempotency-key': orderKey4 },
        payload: { items: [{ productId, quantity: 1 }], paymentMethod: 'cash' },
      });
      expect(orderRes4.statusCode).toBe(201);
      const order4Id = orderRes4.json<{ order: { id: string } }>().order.id;
      createdOrderIds.push(order4Id);

      const recoveredKds = await staffClient.nextEvent(
        (f) => f.event === 'kds.order_created' && f.data.orderId === order4Id,
      );
      expect(recoveredKds.data.orderId).toBe(order4Id);

      // 4. Graceful shutdown drains open WS clients cleanly with code 1001 Going Away
      const closeWait = staffClient.waitForClose(2_000);
      const startedCloseAt = Date.now();
      await shortApp.close();
      const closeEv = await closeWait;
      expect(closeEv.code).toBe(1001);
      expect(Date.now() - startedCloseAt).toBeLessThan(1_500);
    } finally {
      await shortApp.close().catch(() => undefined);
    }
  });

  it('terminates unresponsive sockets when heartbeat ping receives no pong', async () => {
    const hbApp = await buildApp({
      env: createTestEnv(),
      checkDatabase: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      realtime: {
        heartbeatIntervalMs: 70,
        authTimeoutMs: 5_000,
      },
    });
    await hbApp.listen({ host: '127.0.0.1', port: 0 });
    const hbWsUrl = getWsUrl(hbApp);

    try {
      const deadClient = await WsTestClient.connect(hbWsUrl, { autoPong: false });
      await deadClient.nextEvent((f) => f.event === 'system.connected');

      const closeEv = await deadClient.waitForClose(2_000);
      expect(closeEv.code).toBe(1006);
    } finally {
      await hbApp.close();
    }
  });
});
