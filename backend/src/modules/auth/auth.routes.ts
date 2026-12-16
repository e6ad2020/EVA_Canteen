import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import type { AuthGuards } from '../../shared/http/auth-guards.js';
import {
  authResponseSchema,
  loginBodySchema,
  logoutBodySchema,
  logoutResponseSchema,
  meResponseSchema,
  refreshBodySchema,
  registerBodySchema,
  updateMeBodySchema,
  updateMeResponseSchema,
} from './auth.schemas.js';
import type { AuthService } from './auth.service.js';
import type { RequestContext } from './auth.types.js';

export interface AuthRoutesOptions {
  authService: AuthService;
  guards: AuthGuards;
}

function buildRequestContext(request: FastifyRequest): RequestContext {
  const userAgentHeader = request.headers['user-agent'];
  const userAgent =
    typeof userAgentHeader === 'string' && userAgentHeader.length > 0
      ? userAgentHeader.slice(0, 512)
      : null;

  return {
    ipAddress: request.ip,
    userAgent,
    requestId: request.id,
  };
}

export const authRoutes: FastifyPluginCallbackZod<AuthRoutesOptions> = (app, opts, done) => {
  const { authService, guards } = opts;

  app.post(
    '/api/v1/auth/register',
    {
      config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Auth'],
        summary: 'Register a new student account',
        body: registerBodySchema,
        response: {
          201: authResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await authService.register(request.body, buildRequestContext(request));
      return reply.status(201).send(result);
    },
  );

  app.post(
    '/api/v1/auth/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Auth'],
        summary: 'Sign in with email and password',
        body: loginBodySchema,
        response: {
          200: authResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await authService.login(request.body, buildRequestContext(request));
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    {
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Auth'],
        summary: 'Rotate refresh token and issue a fresh access token',
        body: refreshBodySchema,
        response: {
          200: authResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await authService.refresh(request.body, buildRequestContext(request));
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/auth/logout',
    {
      preHandler: [guards.optionalAuthenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Auth'],
        summary: 'Revoke the active refresh token family or all sessions',
        body: logoutBodySchema,
        response: {
          200: logoutResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await authService.logout(
        request.body,
        request.authUser,
        buildRequestContext(request),
      );
      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/auth/me',
    {
      preHandler: [guards.authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Get the authenticated user profile',
        security: [{ bearerAuth: [] }],
        response: {
          200: meResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await authService.getMe(request.authUser.id);
      return reply.status(200).send(result);
    },
  );

  app.patch(
    '/api/v1/auth/me',
    {
      preHandler: [guards.authenticate],
      config: { rateLimit: { max: 15, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Auth'],
        summary: 'Update profile avatar or password (revoking other sessions)',
        security: [{ bearerAuth: [] }],
        body: updateMeBodySchema,
        response: {
          200: updateMeResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await authService.updateMe(
        request.authUser.id,
        request.body,
        buildRequestContext(request),
      );
      return reply.status(200).send(result);
    },
  );

  done();
};
