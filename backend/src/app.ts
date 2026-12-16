import crypto from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';

import type { Env } from './config/env.js';
import { DrizzleAuditLogger, NoopAuditLogger } from './infra/db/audit-logger.js';
import type { DbClient } from './infra/db/client.js';
import { createNotificationAdapter, type NotificationPort } from './infra/push/index.js';
import { createRealtimeBroker, type RealtimeBroker } from './infra/realtime/index.js';
import { createMediaStorage, type MediaStoragePort } from './infra/storage/index.js';
import { analyticsRoutes } from './modules/analytics/analytics.routes.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import {
  DrizzleAuthRepository,
  UnavailableAuthRepository,
} from './modules/auth/auth.repository.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { catalogRoutes } from './modules/catalog/catalog.routes.js';
import { CatalogService } from './modules/catalog/catalog.service.js';
import { healthRoutes, type DatabaseCheckResult } from './modules/health/health.routes.js';
import { mediaRoutes } from './modules/media/media.routes.js';
import { MediaService } from './modules/media/media.service.js';
import { notificationsRoutes } from './modules/notifications/notifications.routes.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { ordersRoutes } from './modules/orders/orders.routes.js';
import { OrdersService } from './modules/orders/orders.service.js';
import {
  attachRealtimeBridge,
  RealtimeGateway,
  type RealtimeGatewayConfig,
} from './modules/realtime/index.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { SettingsService } from './modules/settings/settings.service.js';
import { walletRoutes } from './modules/wallet/wallet.routes.js';
import { WalletService } from './modules/wallet/wallet.service.js';
import { registerErrorHandlers } from './shared/errors/error-handler.js';
import { DomainEventBus } from './shared/events/event-bus.js';
import { createAuthGuards } from './shared/http/auth-guards.js';
import { isOriginAllowed } from './shared/http/origin.js';
import { buildLoggerOptions } from './shared/logger.js';
import { TokenService } from './shared/security/jwt.js';

export const API_VERSION = '2.0.0';
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;

export interface BuildAppOptions {
  env: Env;
  checkDatabase: () => Promise<DatabaseCheckResult>;
  db?: DbClient;
  mediaStorage?: MediaStoragePort;
  notificationPort?: NotificationPort;
  eventBus?: DomainEventBus;
  realtimeBroker?: RealtimeBroker;
  realtime?: RealtimeGatewayConfig;
}

function resolveRequestId(req: IncomingMessage): string {
  const headerVal = req.headers['x-request-id'];
  const candidate = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return `req_${crypto.randomUUID()}`;
}

export type AppInstance = FastifyInstance<
  Server,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

export async function buildApp(options: BuildAppOptions): Promise<AppInstance> {
  const { env, checkDatabase } = options;

  const baseApp = Fastify({
    logger: buildLoggerOptions(env),
    trustProxy: env.TRUST_PROXY ? (_address, hop) => hop === 0 : false,
    bodyLimit: 1_048_576, // 1 MiB default JSON cap (media uploads will use multipart stream)
    genReqId: resolveRequestId,
    logController: new LogController({
      requestIdLogLabel: 'requestId',
    }),
  });

  registerErrorHandlers(baseApp);

  const app = baseApp.withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });

  await app.register(helmet, {
    contentSecurityPolicy: env.ENABLE_SWAGGER ? false : undefined,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      callback(null, isOriginAllowed(origin, env));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'ETag'],
    credentials: true,
    maxAge: 86_400,
  });

  await app.register(rateLimit, {
    global: true,
    max: 200,
    timeWindow: '1 minute',
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'EVA Canteen API',
        description: 'Versioned REST & real-time API for the EVA Canteen Flutter platform.',
        version: API_VERSION,
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  if (env.ENABLE_SWAGGER) {
    await app.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: false,
      },
    });
  }

  const tokenService = new TokenService({
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtlDays: env.JWT_REFRESH_TTL_DAYS,
  });

  const mediaStorage = options.mediaStorage ?? createMediaStorage(env);
  const auditLogger = options.db ? new DrizzleAuditLogger(options.db) : new NoopAuditLogger();
  const authRepository = options.db
    ? new DrizzleAuthRepository(options.db)
    : new UnavailableAuthRepository();

  const authService = new AuthService({
    authRepository,
    tokenService,
    auditLogger,
  });

  const findActiveUserById = async (userId: string) => {
    const user = await authRepository.findUserById(userId);
    if (!user || !user.isActive) {
      return null;
    }
    return {
      id: user.id,
      email: user.email,
      role: user.role,
    };
  };

  const guards = createAuthGuards({
    verifyAccessToken: (token) => tokenService.verifyAccessToken(token),
    findActiveUserById,
  });

  const eventBus = options.eventBus ?? new DomainEventBus({ logger: app.log });
  const notificationPort = options.notificationPort ?? createNotificationAdapter(env, app.log);

  const mediaService = new MediaService({
    mediaStorage,
    auditLogger,
  });

  const dbOrNull = options.db ?? null;
  const settingsService = new SettingsService({
    db: dbOrNull,
    eventBus,
  });

  const catalogService = new CatalogService({
    db: dbOrNull,
    settingsService,
    mediaService,
    eventBus,
    logger: app.log,
  });

  const ordersService = new OrdersService({
    db: dbOrNull,
    settingsService,
    eventBus,
    canteenTimezone: env.CANTEEN_TIMEZONE,
  });

  const walletService = new WalletService({
    db: dbOrNull,
    eventBus,
  });

  const analyticsService = new AnalyticsService({
    db: dbOrNull,
    canteenTimezone: env.CANTEEN_TIMEZONE,
  });

  const notificationsService = new NotificationsService({
    db: dbOrNull,
    notificationPort,
    publicAppUrl: env.PUBLIC_APP_URL,
    logger: app.log,
  });

  eventBus.on('order.ready', async (event) => {
    await notificationsService.handleOrderReady(event);
  });

  const realtimeBroker = options.realtimeBroker ?? createRealtimeBroker(app.log);
  const realtimeGateway = new RealtimeGateway({
    server: app.server,
    broker: realtimeBroker,
    verifyAccessToken: (token) => tokenService.verifyAccessToken(token),
    findActiveUserById,
    isOriginAllowed: (origin) => isOriginAllowed(origin, env),
    logger: app.log,
    config: options.realtime,
  });
  const realtimeBridge = attachRealtimeBridge({
    eventBus,
    broker: realtimeBroker,
  });

  app.addHook('preClose', async () => {
    realtimeBridge.close();
    await realtimeGateway.close();
  });

  app.addHook('onClose', async () => {
    realtimeBridge.close();
    await realtimeGateway.close();
    await realtimeBroker.close();
  });

  await app.register(healthRoutes, {
    version: API_VERSION,
    checkDatabase,
    pushEnabled: notificationPort.enabled,
  });

  await app.register(authRoutes, {
    authService,
    guards,
  });

  await app.register(mediaRoutes, {
    mediaService,
    guards,
  });

  await app.register(settingsRoutes, {
    settingsService,
    guards,
  });

  await app.register(catalogRoutes, {
    catalogService,
    guards,
  });

  await app.register(ordersRoutes, {
    ordersService,
    guards,
  });

  await app.register(walletRoutes, {
    walletService,
    guards,
  });

  await app.register(analyticsRoutes, {
    analyticsService,
    guards,
  });

  await app.register(notificationsRoutes, {
    notificationsService,
    guards,
  });

  return app;
}
