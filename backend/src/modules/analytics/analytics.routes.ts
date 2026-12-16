import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { ADMIN_ONLY, type AuthGuards } from '../../shared/http/auth-guards.js';
import { analyticsQuerySchema, analyticsResponseSchema } from './analytics.schemas.js';
import type { AnalyticsService } from './analytics.service.js';

export interface AnalyticsRoutesOptions {
  analyticsService: AnalyticsService;
  guards: AuthGuards;
}

export const analyticsRoutes: FastifyPluginCallbackZod<AnalyticsRoutesOptions> = (
  app,
  opts,
  done,
) => {
  const { analyticsService, guards } = opts;

  app.get(
    '/api/v1/admin/analytics',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      schema: {
        tags: ['Admin Analytics'],
        summary: 'Compute monthly canteen sales KPIs, ranking, and low-stock alerts',
        security: [{ bearerAuth: [] }],
        querystring: analyticsQuerySchema,
        response: {
          200: analyticsResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const snapshot = await analyticsService.getMonthlyAnalytics(request.query);
      return reply.status(200).send(snapshot);
    },
  );

  done();
};
