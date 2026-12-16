import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import type { AuthGuards } from '../../shared/http/auth-guards.js';
import {
  registerPushTokenBodySchema,
  registerPushTokenResponseSchema,
  unregisterPushTokenBodySchema,
  unregisterPushTokenResponseSchema,
} from './notifications.schemas.js';
import type { NotificationsService } from './notifications.service.js';

export interface NotificationsRoutesOptions {
  notificationsService: NotificationsService;
  guards: AuthGuards;
}

export const notificationsRoutes: FastifyPluginCallbackZod<NotificationsRoutesOptions> = (
  app,
  opts,
  done,
) => {
  const { notificationsService, guards } = opts;

  app.post(
    '/api/v1/push-tokens',
    {
      preHandler: [guards.authenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Notifications'],
        summary: 'Register or reassign a device FCM push token for the authenticated user',
        security: [{ bearerAuth: [] }],
        body: registerPushTokenBodySchema,
        response: {
          200: registerPushTokenResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await notificationsService.registerPushToken(
        request.authUser.id,
        request.body,
      );
      return reply.status(200).send(result);
    },
  );

  app.delete(
    '/api/v1/push-tokens',
    {
      preHandler: [guards.authenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Notifications'],
        summary: 'Unregister a device FCM push token owned by the authenticated user',
        security: [{ bearerAuth: [] }],
        body: unregisterPushTokenBodySchema,
        response: {
          200: unregisterPushTokenResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await notificationsService.unregisterPushToken(
        request.authUser.id,
        request.body.token,
      );
      return reply.status(200).send(result);
    },
  );

  done();
};
