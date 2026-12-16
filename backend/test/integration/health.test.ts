import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';

function createTestEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'test-access-secret-with-more-than-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-with-more-than-32-chars',
    ENABLE_SWAGGER: 'true',
    ...overrides,
  });
}

describe('Health, security headers, OpenAPI & error envelope', () => {
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it('GET /api/v1/health/live returns 200 without invoking database check', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 2 }),
    );
    app = await buildApp({ env: createTestEnv(), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/live',
    });

    expect(res.statusCode).toBe(200);
    expect(checkDatabase).not.toHaveBeenCalled();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toMatch(/^req_/);

    const body = res.json<{ status: string; service: string; version: string }>();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('eva-canteen-api');
    expect(body.version).toBe('2.0.0');
  });

  it('GET /api/v1/health/ready returns 200 when database is reachable', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 4 }),
    );
    app = await buildApp({ env: createTestEnv(), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/ready',
    });

    expect(res.statusCode).toBe(200);
    expect(checkDatabase).toHaveBeenCalledTimes(1);

    const body = res.json<{
      status: string;
      checks: { database: { status: string; latencyMs: number } };
    }>();
    expect(body.status).toBe('ready');
    expect(body.checks.database).toEqual({ status: 'up', latencyMs: 4 });
  });

  it('GET /api/v1/health/ready returns 503 when database check fails', async () => {
    const checkDatabase = vi.fn(async () => Promise.reject(new Error('Connection refused')));
    app = await buildApp({ env: createTestEnv(), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/ready',
    });

    expect(res.statusCode).toBe(503);
    const body = res.json<{
      status: string;
      checks: { database: { status: string; message: string } };
    }>();
    expect(body.status).toBe('degraded');
    expect(body.checks.database.status).toBe('down');
    expect(body.checks.database.message).toBe('Connection refused');
  });

  it('returns structured 404 JSON envelope with echoed x-request-id', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 1 }),
    );
    app = await buildApp({ env: createTestEnv(), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/does-not-exist',
      headers: {
        'x-request-id': 'client-trace-42',
      },
    });

    expect(res.statusCode).toBe(404);
    expect(res.headers['x-request-id']).toBe('client-trace-42');
    expect(res.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: 'client-trace-42',
      },
    });
  });

  it('exposes OpenAPI 3.1 JSON spec when ENABLE_SWAGGER=true', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 1 }),
    );
    app = await buildApp({ env: createTestEnv({ ENABLE_SWAGGER: 'true' }), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/docs/json',
    });

    expect(res.statusCode).toBe(200);
    const spec = res.json<{
      openapi: string;
      info: { title: string };
      paths: Record<string, unknown>;
    }>();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('EVA Canteen API');
    expect(spec.paths['/api/v1/health/live']).toBeDefined();
    expect(spec.paths['/api/v1/health/ready']).toBeDefined();
  });

  it('disables Swagger UI when ENABLE_SWAGGER=false', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 1 }),
    );
    app = await buildApp({ env: createTestEnv({ ENABLE_SWAGGER: 'false' }), checkDatabase });

    const res = await app.inject({
      method: 'GET',
      url: '/docs/json',
    });

    expect(res.statusCode).toBe(404);
  });

  it('trusts only the edge proxy hop when TRUST_PROXY=true', async () => {
    const checkDatabase = vi.fn(async () =>
      Promise.resolve({ status: 'up' as const, latencyMs: 1 }),
    );
    app = await buildApp({ env: createTestEnv({ TRUST_PROXY: 'true' }), checkDatabase });

    let observedIp = '';
    app.addHook('onRequest', async (request) => {
      observedIp = request.ip;
      await Promise.resolve();
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/live',
      headers: {
        'x-forwarded-for': '1.2.3.4, 203.0.113.50',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(observedIp).toBe('203.0.113.50');
  });
});
