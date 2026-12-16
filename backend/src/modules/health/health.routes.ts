import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

export interface DatabaseCheckResult {
  status: 'up';
  latencyMs: number;
}

export interface HealthRoutesOptions {
  version: string;
  checkDatabase: () => Promise<DatabaseCheckResult>;
  pushEnabled?: boolean;
}

const liveResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('eva-canteen-api'),
  version: z.string(),
  uptimeSeconds: z.number(),
  timestamp: z.string(),
});

const readyResponseSchema = z.object({
  status: z.literal('ready'),
  service: z.literal('eva-canteen-api'),
  version: z.string(),
  checks: z.object({
    database: z.object({
      status: z.literal('up'),
      latencyMs: z.number(),
    }),
    push: z.object({
      status: z.enum(['enabled', 'disabled']),
    }),
  }),
  timestamp: z.string(),
});

const degradedResponseSchema = z.object({
  status: z.literal('degraded'),
  service: z.literal('eva-canteen-api'),
  version: z.string(),
  checks: z.object({
    database: z.object({
      status: z.literal('down'),
      message: z.string(),
    }),
    push: z.object({
      status: z.enum(['enabled', 'disabled']),
    }),
  }),
  timestamp: z.string(),
});

export const healthRoutes: FastifyPluginCallbackZod<HealthRoutesOptions> = (app, opts, done) => {
  app.get(
    '/api/v1/health/live',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['Health'],
        summary: 'Liveness probe',
        description:
          'Zero-dependency liveness check for Render wake/keep-alive pings and container healthchecks.',
        response: {
          200: liveResponseSchema,
        },
      },
    },
    (_request, reply) => {
      void reply.status(200).send({
        status: 'ok',
        service: 'eva-canteen-api',
        version: opts.version,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    },
  );

  app.get(
    '/api/v1/health/ready',
    {
      schema: {
        tags: ['Health'],
        summary: 'Readiness probe',
        description:
          'Verifies PostgreSQL database connectivity before accepting production traffic.',
        response: {
          200: readyResponseSchema,
          503: degradedResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const pushStatus = opts.pushEnabled ? ('enabled' as const) : ('disabled' as const);
      try {
        const dbCheck = await opts.checkDatabase();
        return await reply.status(200).send({
          status: 'ready',
          service: 'eva-canteen-api',
          version: opts.version,
          checks: {
            database: dbCheck,
            push: { status: pushStatus },
          },
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        request.log.error({ err, event: 'readiness_check_failed' }, 'Database readiness failed');
        return await reply.status(503).send({
          status: 'degraded',
          service: 'eva-canteen-api',
          version: opts.version,
          checks: {
            database: {
              status: 'down',
              message: err instanceof Error ? err.message : 'Database check failed',
            },
            push: { status: pushStatus },
          },
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  done();
};
