import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { STAFF_OR_ADMIN, type AuthGuards } from '../../shared/http/auth-guards.js';
import { requireIdempotencyKey } from '../../shared/http/idempotency.js';
import {
  adminOrdersQuerySchema,
  cancelOrderBodySchema,
  createOrderBodySchema,
  createOrderResponseSchema,
  myOrdersQuerySchema,
  orderIdParamsSchema,
  paginatedOrdersResponseSchema,
  quoteBodySchema,
  quoteResponseSchema,
  singleOrderResponseSchema,
  updateOrderStatusBodySchema,
} from './orders.schemas.js';
import type { OrdersService } from './orders.service.js';

export interface OrdersRoutesOptions {
  ordersService: OrdersService;
  guards: AuthGuards;
}

export const ordersRoutes: FastifyPluginCallbackZod<OrdersRoutesOptions> = (app, opts, done) => {
  const { ordersService, guards } = opts;

  app.post(
    '/api/v1/orders/quote',
    {
      preHandler: [guards.optionalAuthenticate],
      schema: {
        tags: ['Orders'],
        summary: 'Compute server-authoritative order subtotal and bundle discounts',
        body: quoteBodySchema,
        response: {
          200: quoteResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const quote = await ordersService.quote(request.body);
      return reply.status(200).send({ quote });
    },
  );

  app.post(
    '/api/v1/orders',
    {
      preHandler: [guards.optionalAuthenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Orders'],
        summary: 'Place an idempotent order with atomic stock and wallet checks',
        body: createOrderBodySchema,
        response: {
          201: createOrderResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const idempotencyKey = requireIdempotencyKey(request.headers['idempotency-key']);
      const result = await ordersService.createOrder(
        request.body,
        request.authUser,
        idempotencyKey,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      if (result.replayed) {
        reply.header('idempotency-replayed', 'true');
      }
      return reply.status(201).send(result.body);
    },
  );

  app.get(
    '/api/v1/orders/me',
    {
      preHandler: [guards.authenticate],
      schema: {
        tags: ['Orders'],
        summary: 'List authenticated student orders using cursor pagination',
        security: [{ bearerAuth: [] }],
        querystring: myOrdersQuerySchema,
        response: {
          200: paginatedOrdersResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await ordersService.getMyOrders(request.authUser.id, request.query);
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/orders/:id/cancel',
    {
      preHandler: [guards.authenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Orders'],
        summary: 'Cancel an order and atomically restore stock and refund wallet balance',
        security: [{ bearerAuth: [] }],
        params: orderIdParamsSchema,
        body: cancelOrderBodySchema,
        response: {
          200: singleOrderResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const order = await ordersService.cancelOrder(
        request.params.id,
        request.authUser.id,
        request.authUser.role,
        request.body.reason,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ order });
    },
  );

  app.get(
    '/api/v1/admin/orders',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...STAFF_OR_ADMIN)],
      schema: {
        tags: ['Admin KDS'],
        summary: 'List orders for Kitchen Display System with pagination and filtering',
        security: [{ bearerAuth: [] }],
        querystring: adminOrdersQuerySchema,
        response: {
          200: paginatedOrdersResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await ordersService.getAdminOrders(request.query);
      return reply.status(200).send(result);
    },
  );

  app.patch(
    '/api/v1/admin/orders/:id/status',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...STAFF_OR_ADMIN)],
      config: { rateLimit: { max: 120, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin KDS'],
        summary: 'Advance or cancel an order in KDS and trigger ready notifications on delivery',
        security: [{ bearerAuth: [] }],
        params: orderIdParamsSchema,
        body: updateOrderStatusBodySchema,
        response: {
          200: singleOrderResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const order = await ordersService.updateOrderStatus(
        request.params.id,
        request.body.status,
        request.authUser.id,
        request.authUser.role,
        request.body.cancelReason,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ order });
    },
  );

  done();
};
