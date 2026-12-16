import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { ADMIN_ONLY, type AuthGuards } from '../../shared/http/auth-guards.js';
import { requireIdempotencyKey } from '../../shared/http/idempotency.js';
import {
  adjustWalletBodySchema,
  adjustWalletResponseSchema,
  adminWalletsQuerySchema,
  adminWalletsResponseSchema,
  myWalletResponseSchema,
  myWalletTransactionsQuerySchema,
  paginatedWalletTransactionsResponseSchema,
  walletUserIdParamsSchema,
} from './wallet.schemas.js';
import type { WalletService } from './wallet.service.js';

export interface WalletRoutesOptions {
  walletService: WalletService;
  guards: AuthGuards;
}

export const walletRoutes: FastifyPluginCallbackZod<WalletRoutesOptions> = (app, opts, done) => {
  const { walletService, guards } = opts;

  app.get(
    '/api/v1/wallet/me',
    {
      preHandler: [guards.authenticate],
      schema: {
        tags: ['Wallet'],
        summary: 'Get authenticated user wallet balance',
        security: [{ bearerAuth: [] }],
        response: {
          200: myWalletResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const wallet = await walletService.getMyWallet(request.authUser.id);
      return reply.status(200).send({ wallet });
    },
  );

  app.get(
    '/api/v1/wallet/me/transactions',
    {
      preHandler: [guards.authenticate],
      schema: {
        tags: ['Wallet'],
        summary: 'List authenticated user wallet transactions with cursor pagination',
        security: [{ bearerAuth: [] }],
        querystring: myWalletTransactionsQuerySchema,
        response: {
          200: paginatedWalletTransactionsResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await walletService.getMyTransactions(request.authUser.id, request.query);
      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/admin/wallets',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      schema: {
        tags: ['Admin Wallets'],
        summary: 'Search user wallets and recent ledger transactions',
        security: [{ bearerAuth: [] }],
        querystring: adminWalletsQuerySchema,
        response: {
          200: adminWalletsResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await walletService.getAdminWallets(request.query);
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/admin/wallets/:userId/adjust',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Wallets'],
        summary: 'Idempotently credit, deduct, or set a user wallet balance',
        security: [{ bearerAuth: [] }],
        params: walletUserIdParamsSchema,
        body: adjustWalletBodySchema,
        response: {
          200: adjustWalletResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const idempotencyKey = requireIdempotencyKey(request.headers['idempotency-key']);
      const result = await walletService.adjustWallet(
        request.params.userId,
        request.body,
        request.authUser.id,
        idempotencyKey,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      if (result.replayed) {
        reply.header('idempotency-replayed', 'true');
      }
      return reply.status(200).send(result.body);
    },
  );

  done();
};
