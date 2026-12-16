import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';

import { InMemoryRealtimeBroker } from '../../src/infra/realtime/in-memory-realtime.broker.js';
import { attachRealtimeBridge } from '../../src/modules/realtime/realtime.bridge.js';
import { RealtimeGateway } from '../../src/modules/realtime/realtime.gateway.js';
import {
  ADMIN_KDS_ROOM,
  createRealtimeEnvelope,
  parseClientWsMessage,
  PUBLIC_CATALOG_ROOM,
  SlidingWindowRateLimiter,
  userRoom,
} from '../../src/modules/realtime/realtime.protocol.js';
import { DomainEventBus } from '../../src/shared/events/event-bus.js';

describe('realtime protocol, broker, bridge & gateway unit tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('parseClientWsMessage', () => {
    it('accepts valid auth, unauth, and ping frames and rejects unsupported/invalid frames', () => {
      expect(parseClientWsMessage(JSON.stringify({ type: 'ping' }))).toEqual({
        ok: true,
        message: { type: 'ping' },
      });

      expect(parseClientWsMessage(JSON.stringify({ type: 'unauth' }))).toEqual({
        ok: true,
        message: { type: 'unauth' },
      });

      expect(
        parseClientWsMessage(JSON.stringify({ type: 'auth', token: '  abc.def.ghi  ' })),
      ).toEqual({
        ok: true,
        message: { type: 'auth', token: 'abc.def.ghi' },
      });

      expect(parseClientWsMessage('not-json')).toEqual({
        ok: false,
        code: 'INVALID_MESSAGE',
        message: 'WebSocket message must be valid JSON.',
      });

      expect(parseClientWsMessage(JSON.stringify({ type: 'auth', token: '' }))).toEqual({
        ok: false,
        code: 'INVALID_MESSAGE',
        message: 'Invalid WebSocket message payload.',
      });

      expect(parseClientWsMessage(JSON.stringify({ type: 'ping', extra: true }))).toEqual({
        ok: false,
        code: 'INVALID_MESSAGE',
        message: 'Invalid WebSocket message payload.',
      });

      expect(
        parseClientWsMessage(JSON.stringify({ type: 'place_order', items: [{ id: '1' }] })),
      ).toEqual({
        ok: false,
        code: 'UNSUPPORTED_MESSAGE_TYPE',
        message: 'WebSocket is push-only. Use REST /api/v1 endpoints for mutations.',
      });
    });
  });

  describe('SlidingWindowRateLimiter', () => {
    it('enforces sliding window limits and resets cleanly after window elapses', () => {
      const limiter = new SlidingWindowRateLimiter(3, 1_000);

      expect(limiter.consume(1_000)).toEqual({ allowed: true, remaining: 2, retryAfterMs: 0 });
      expect(limiter.consume(1_100)).toEqual({ allowed: true, remaining: 1, retryAfterMs: 0 });
      expect(limiter.consume(1_200)).toEqual({ allowed: true, remaining: 0, retryAfterMs: 0 });

      const blocked = limiter.consume(1_300);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.retryAfterMs).toBe(700);

      // Once t = 2_000 (1_000ms after first event), window slides open for 1 slot
      expect(limiter.consume(2_000)).toEqual({ allowed: true, remaining: 0, retryAfterMs: 0 });

      limiter.reset();
      expect(limiter.consume(2_050)).toEqual({ allowed: true, remaining: 2, retryAfterMs: 0 });
    });
  });

  describe('InMemoryRealtimeBroker', () => {
    it('delivers room messages to subscribers and isolates subscriber exceptions', async () => {
      const loggerError = vi.fn();
      const broker = new InMemoryRealtimeBroker({ error: loggerError });

      const received: Array<{ room: string; event: string }> = [];
      const badUnsub = broker.subscribe(() => {
        throw new Error('boom');
      });
      const goodUnsub = broker.subscribe((room, envelope) => {
        received.push({ room, event: envelope.event });
      });

      broker.publish(
        PUBLIC_CATALOG_ROOM,
        createRealtimeEnvelope('catalog.version_changed', { version: 2, reason: 'test' }),
      );

      expect(loggerError).toHaveBeenCalledTimes(1);
      expect(received).toEqual([{ room: 'public:catalog', event: 'catalog.version_changed' }]);

      badUnsub();
      goodUnsub();
      broker.publish(
        PUBLIC_CATALOG_ROOM,
        createRealtimeEnvelope('catalog.version_changed', { version: 3, reason: 'after_unsub' }),
      );
      expect(received).toHaveLength(1);

      await broker.close();
    });
  });

  describe('attachRealtimeBridge', () => {
    it('maps domain events onto strict public, user, and KDS rooms without cross-leaks', () => {
      const eventBus = new DomainEventBus();
      const broker = new InMemoryRealtimeBroker();
      const published: Array<{ room: string; event: string; data: unknown }> = [];

      broker.subscribe((room, envelope) => {
        published.push({ room, event: envelope.event, data: envelope.data });
      });

      const bridge = attachRealtimeBridge({ eventBus, broker });

      // Directly fire registered handlers deterministically by wrapping emit or awaiting microtask:
      eventBus.emit('catalog.version_changed', { version: 5, reason: 'product_created' });
      eventBus.emit('settings.changed', {
        canteenOpen: false,
        paymentMethods: { cash: true, card: false, wallet: true },
        currencySymbol: 'L.E',
        changed: { canteenOpen: true, paymentMethods: false, currencySymbol: false },
      });
      eventBus.emit('settings.changed', {
        canteenOpen: false,
        paymentMethods: { cash: true, card: false, wallet: true },
        currencySymbol: 'L.E',
      });
      eventBus.emit('product.stock_changed', {
        productId: 'prod-1',
        slug: 'pizza',
        quantity: 4,
        isUnlimited: false,
      });
      eventBus.emit('order.created', {
        orderId: 'ord-1',
        orderNumber: 'ORD-1-16-12-2026',
        pickupSequence: 1,
        businessDate: '2026-12-16',
        userId: 'user-1',
        status: 'pending',
        paymentMethod: 'wallet',
        totalAmountMinor: 6500,
        createdAt: '2026-12-16T08:00:00.000Z',
      });
      eventBus.emit('order.created', {
        orderId: 'ord-guest',
        orderNumber: 'ORD-2-16-12-2026',
        pickupSequence: 2,
        businessDate: '2026-12-16',
        userId: null,
        status: 'pending',
        paymentMethod: 'cash',
        totalAmountMinor: 4500,
        createdAt: '2026-12-16T08:01:00.000Z',
      });
      eventBus.emit('order.status_changed', {
        orderId: 'ord-1',
        orderNumber: 'ORD-1-16-12-2026',
        pickupSequence: 1,
        userId: 'user-1',
        previousStatus: 'pending',
        status: 'preparing',
        updatedAt: '2026-12-16T08:02:00.000Z',
      });
      eventBus.emit('wallet.balance_changed', {
        userId: 'user-1',
        balanceMinor: 15000,
        deltaMinor: 5000,
        reason: 'Top-up',
        actorType: 'admin',
      });
      eventBus.emit('wallet.balance_changed', {
        userId: 'user-1',
        balanceMinor: 8500,
        deltaMinor: -6500,
        reason: 'Order ORD-1',
        actorType: 'order',
      });

      return new Promise<void>((resolve) => {
        setTimeout(() => {
          expect(published).toEqual([
            {
              room: PUBLIC_CATALOG_ROOM,
              event: 'catalog.version_changed',
              data: { version: 5, reason: 'product_created' },
            },
            {
              room: PUBLIC_CATALOG_ROOM,
              event: 'canteen.status_changed',
              data: { canteenOpen: false },
            },
            {
              room: PUBLIC_CATALOG_ROOM,
              event: 'canteen.status_changed',
              data: { canteenOpen: false },
            },
            {
              room: PUBLIC_CATALOG_ROOM,
              event: 'payment_methods.changed',
              data: { paymentMethods: { cash: true, card: false, wallet: true } },
            },
            {
              room: PUBLIC_CATALOG_ROOM,
              event: 'product.stock_changed',
              data: { productId: 'prod-1', slug: 'pizza', quantity: 4, isUnlimited: false },
            },
            {
              room: userRoom('user-1'),
              event: 'order.created',
              data: {
                orderId: 'ord-1',
                orderNumber: 'ORD-1-16-12-2026',
                pickupSequence: 1,
                businessDate: '2026-12-16',
                status: 'pending',
                paymentMethod: 'wallet',
                totalAmountMinor: 6500,
                totalAmount: 65,
                createdAt: '2026-12-16T08:00:00.000Z',
              },
            },
            {
              room: ADMIN_KDS_ROOM,
              event: 'kds.order_created',
              data: {
                orderId: 'ord-1',
                orderNumber: 'ORD-1-16-12-2026',
                pickupSequence: 1,
                businessDate: '2026-12-16',
                userId: 'user-1',
                status: 'pending',
                paymentMethod: 'wallet',
                totalAmountMinor: 6500,
                totalAmount: 65,
                createdAt: '2026-12-16T08:00:00.000Z',
              },
            },
            {
              room: ADMIN_KDS_ROOM,
              event: 'kds.order_created',
              data: {
                orderId: 'ord-guest',
                orderNumber: 'ORD-2-16-12-2026',
                pickupSequence: 2,
                businessDate: '2026-12-16',
                userId: null,
                status: 'pending',
                paymentMethod: 'cash',
                totalAmountMinor: 4500,
                totalAmount: 45,
                createdAt: '2026-12-16T08:01:00.000Z',
              },
            },
            {
              room: userRoom('user-1'),
              event: 'order.status_changed',
              data: {
                orderId: 'ord-1',
                orderNumber: 'ORD-1-16-12-2026',
                pickupSequence: 1,
                previousStatus: 'pending',
                status: 'preparing',
                updatedAt: '2026-12-16T08:02:00.000Z',
              },
            },
            {
              room: ADMIN_KDS_ROOM,
              event: 'kds.order_updated',
              data: {
                orderId: 'ord-1',
                orderNumber: 'ORD-1-16-12-2026',
                pickupSequence: 1,
                userId: 'user-1',
                previousStatus: 'pending',
                status: 'preparing',
                updatedAt: '2026-12-16T08:02:00.000Z',
              },
            },
            {
              room: userRoom('user-1'),
              event: 'wallet.balance_changed',
              data: {
                userId: 'user-1',
                balanceMinor: 15000,
                balance: 150,
                deltaMinor: 5000,
                delta: 50,
                reason: 'Top-up',
                actorType: 'admin',
              },
            },
            {
              room: ADMIN_KDS_ROOM,
              event: 'admin.wallet_adjusted',
              data: {
                userId: 'user-1',
                balanceMinor: 15000,
                balance: 150,
                deltaMinor: 5000,
                delta: 50,
                reason: 'Top-up',
                actorType: 'admin',
              },
            },
            {
              room: userRoom('user-1'),
              event: 'wallet.balance_changed',
              data: {
                userId: 'user-1',
                balanceMinor: 8500,
                balance: 85,
                deltaMinor: -6500,
                delta: -65,
                reason: 'Order ORD-1',
                actorType: 'order',
              },
            },
          ]);

          bridge.close();
          bridge.close(); // idempotent
          resolve();
        }, 15);
      });
    });
  });

  describe('RealtimeGateway backpressure protection', () => {
    it('terminates sockets whose bufferedAmount exceeds maxBufferedAmountBytes', async () => {
      const server = http.createServer();
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          resolve();
        });
      });

      const address = server.address() as AddressInfo;
      const broker = new InMemoryRealtimeBroker();
      const warnLogger = vi.fn();

      const gateway = new RealtimeGateway({
        server,
        broker,
        verifyAccessToken: () => Promise.reject(new Error('not used')),
        findActiveUserById: () => Promise.resolve(null),
        isOriginAllowed: () => true,
        logger: {
          info: vi.fn(),
          warn: warnLogger,
          error: vi.fn(),
          debug: vi.fn(),
        },
        config: {
          maxBufferedAmountBytes: 16,
          heartbeatIntervalMs: 30_000,
        },
      });

      const client = new WebSocket(`ws://127.0.0.1:${String(address.port)}/ws/v1`);
      const closedPromise = new Promise<number>((resolve) => {
        client.once('close', (code) => {
          resolve(code);
        });
      });

      await new Promise<void>((resolve) => {
        client.once('message', () => {
          resolve();
        });
      });

      vi.spyOn(WebSocket.prototype, 'bufferedAmount', 'get').mockReturnValue(128);
      broker.publish(
        PUBLIC_CATALOG_ROOM,
        createRealtimeEnvelope('catalog.version_changed', {
          version: 1,
          reason: 'backpressure_test',
        }),
      );

      const closeCode = await closedPromise;
      expect(closeCode).toBe(1006);
      expect(gateway.getStats().totalConnections).toBe(0);
      expect(warnLogger).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'ws_backpressure_terminate' }),
      );

      await gateway.close();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    });
  });
});
