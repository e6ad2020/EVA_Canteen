import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { ADMIN_ONLY, type AuthGuards } from '../../shared/http/auth-guards.js';
import { updateSettingsBodySchema, updateSettingsResponseSchema } from './settings.schemas.js';
import type { SettingsService } from './settings.service.js';

export interface SettingsRoutesOptions {
  settingsService: SettingsService;
  guards: AuthGuards;
}

export const settingsRoutes: FastifyPluginCallbackZod<SettingsRoutesOptions> = (
  app,
  opts,
  done,
) => {
  const { settingsService, guards } = opts;

  app.patch(
    '/api/v1/admin/settings',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Settings'],
        summary: 'Update canteen open state, enabled payment methods, or currency symbol',
        security: [{ bearerAuth: [] }],
        body: updateSettingsBodySchema,
        response: {
          200: updateSettingsResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const settings = await settingsService.updateSettings(request.body, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(200).send({ settings });
    },
  );

  done();
};
