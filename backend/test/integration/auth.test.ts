import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import { auditLogs, refreshTokens, users } from '../../src/infra/db/schema/index.js';
import { JWT_AUDIENCE, JWT_ISSUER } from '../../src/shared/security/jwt.js';
import { hashScryptPassword } from '../../src/shared/security/password.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
const TEST_ACCESS_SECRET = 'integration-access-secret-more-than-32-chars';
const TEST_REFRESH_SECRET = 'integration-refresh-secret-more-than-32-chars';

function createTestEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: process.env.DATABASE_SSL ?? 'disable',
    JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: '30',
    ENABLE_SWAGGER: 'true',
    ...overrides,
  });
}

describe.runIf(Boolean(databaseUrl))('Auth module integration', () => {
  let pool: pg.Pool;
  let db: DbClient;
  let app: FastifyInstance;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    pool = createDbPool(databaseUrl);
    db = createDbClient(pool);
    await runMigrations(pool);
    app = await buildApp({
      env: createTestEnv(),
      db,
      checkDatabase: () => pingDatabase(pool),
    });
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
    await pool.end();
  });

  async function seedCustomUser(params: {
    email: string;
    password: string;
    role: 'student' | 'staff' | 'admin';
    isActive?: boolean;
  }): Promise<string> {
    const passwordHash = await hashScryptPassword(params.password);
    const inserted = await db
      .insert(users)
      .values({
        email: params.email.toLowerCase(),
        passwordHash,
        role: params.role,
        isActive: params.isActive ?? true,
        balanceMinor: 0,
      })
      .returning({ id: users.id });

    const id = inserted[0]?.id;
    if (!id) {
      throw new Error('Failed to insert test user');
    }
    createdUserIds.push(id);
    return id;
  }

  it('registers a student account, ignores role mass assignment, rejects short passwords and duplicates', async () => {
    const email = `m3-reg-${crypto.randomUUID().slice(0, 8)}@eva.edu`;

    const badPasswordRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email,
        password: 'short',
      },
    });
    expect(badPasswordRes.statusCode).toBe(422);

    const registerRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: email.toUpperCase(),
        password: 'StudentPassword!2026',
        profilePic: 'pic3',
        role: 'admin',
        balanceMinor: 999999,
      },
    });
    expect(registerRes.statusCode).toBe(201);

    const registered = registerRes.json<{
      user: {
        id: string;
        email: string;
        role: string;
        profilePic: string;
        balanceMinor: number;
        passwordHash?: string;
      };
      tokens: { accessToken: string; refreshToken: string; tokenType: string; expiresIn: number };
    }>();

    createdUserIds.push(registered.user.id);
    expect(registered.user.email).toBe(email);
    expect(registered.user.role).toBe('student');
    expect(registered.user.profilePic).toBe('pic3');
    expect(registered.user.balanceMinor).toBe(0);
    expect(registered.user.passwordHash).toBeUndefined();
    expect(registered.tokens.tokenType).toBe('Bearer');
    expect(registered.tokens.expiresIn).toBe(900);

    const duplicateRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: email.toUpperCase(),
        password: 'AnotherPassword!2026',
      },
    });
    expect(duplicateRes.statusCode).toBe(409);
    expect(duplicateRes.json<{ error: { code: string } }>().error.code).toBe(
      'EMAIL_ALREADY_EXISTS',
    );
  });

  it('authenticates student, staff, and admin roles and enforces active-account & credential checks', async () => {
    const staffEmail = `m3-staff-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const adminEmail = `m3-admin-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const disabledEmail = `m3-disabled-${crypto.randomUUID().slice(0, 8)}@eva.edu`;

    await seedCustomUser({ email: staffEmail, password: 'StaffPassword!2026', role: 'staff' });
    await seedCustomUser({ email: adminEmail, password: 'AdminPassword!2026', role: 'admin' });
    await seedCustomUser({
      email: disabledEmail,
      password: 'DisabledPassword!2026',
      role: 'student',
      isActive: false,
    });

    const staffLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: staffEmail, password: 'StaffPassword!2026' },
    });
    expect(staffLogin.statusCode).toBe(200);
    expect(staffLogin.json<{ user: { role: string } }>().user.role).toBe('staff');

    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: adminEmail, password: 'AdminPassword!2026' },
    });
    expect(adminLogin.statusCode).toBe(200);
    expect(adminLogin.json<{ user: { role: string } }>().user.role).toBe('admin');

    const wrongPass = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: adminEmail, password: 'WrongPassword!1' },
    });
    expect(wrongPass.statusCode).toBe(401);
    expect(wrongPass.json<{ error: { code: string } }>().error.code).toBe('INVALID_CREDENTIALS');

    const missingUser = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nonexistent@eva.edu', password: 'AnyPassword!1' },
    });
    expect(missingUser.statusCode).toBe(401);
    expect(missingUser.json<{ error: { code: string } }>().error.code).toBe('INVALID_CREDENTIALS');

    const disabledRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: disabledEmail, password: 'DisabledPassword!2026' },
    });
    expect(disabledRes.statusCode).toBe(403);
    expect(disabledRes.json<{ error: { code: string } }>().error.code).toBe('ACCOUNT_DISABLED');
  });

  it('protects GET /api/v1/auth/me against missing, malformed, tampered, and expired tokens', async () => {
    const email = `m3-me-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const registerRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'MePassword!2026' },
    });
    const { user, tokens } = registerRes.json<{
      user: { id: string; email: string };
      tokens: { accessToken: string };
    }>();
    createdUserIds.push(user.id);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ user: { email: string } }>().user.email).toBe(email);

    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: 'Basic abc' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/auth/me',
          headers: { authorization: `Bearer ${tokens.accessToken}tampered` },
        })
      ).statusCode,
    ).toBe(401);

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = await new SignJWT({ email, role: 'student', typ: 'access' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setJti(crypto.randomUUID())
      .setIssuedAt(nowSec - 1000)
      .setExpirationTime(nowSec - 10)
      .sign(new TextEncoder().encode(TEST_ACCESS_SECRET));

    const expiredRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${expiredJwt}` },
    });
    expect(expiredRes.statusCode).toBe(401);
    expect(expiredRes.json<{ error: { code: string } }>().error.code).toBe('TOKEN_EXPIRED');
  });

  it('rotates refresh tokens, revokes the entire family on token reuse, and audits the event', async () => {
    const email = `m3-rot-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'RotatePassword!2026' },
    });
    const regBody = regRes.json<{
      user: { id: string };
      tokens: { refreshToken: string };
    }>();
    createdUserIds.push(regBody.user.id);

    const rt1 = regBody.tokens.refreshToken;

    const refreshRes1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt1 },
    });
    expect(refreshRes1.statusCode).toBe(200);
    const rt2 = refreshRes1.json<{ tokens: { refreshToken: string } }>().tokens.refreshToken;
    expect(rt2).not.toBe(rt1);

    // Replay the already-rotated rt1 -> must fail AND revoke rt2's entire token family
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt1 },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(replayRes.json<{ error: { code: string } }>().error.code).toBe('REFRESH_TOKEN_REUSED');

    // Now the legitimate rt2 must also be revoked
    const afterRevokeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt2 },
    });
    expect(afterRevokeRes.statusCode).toBe(401);
    expect(afterRevokeRes.json<{ error: { code: string } }>().error.code).toBe(
      'REFRESH_TOKEN_REUSED',
    );

    const familyRows = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, regBody.user.id));
    expect(familyRows.length).toBe(2);
    expect(familyRows.every((row) => row.revokedAt !== null)).toBe(true);

    const reuseAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, regBody.user.id));
    expect(reuseAudits.some((a) => a.action === 'auth.refresh_token_reuse_detected')).toBe(true);
  });

  it('supports profile updates, password changes revoking other sessions, and single/all logout', async () => {
    const email = `m3-patch-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'InitialPassword!1' },
    });
    const sessionA = regRes.json<{
      user: { id: string };
      tokens: { accessToken: string; refreshToken: string };
    }>();
    createdUserIds.push(sessionA.user.id);

    const loginBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'InitialPassword!1' },
    });
    const sessionB = loginBRes.json<{
      tokens: { accessToken: string; refreshToken: string };
    }>();

    // Update avatar only
    const avatarRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${sessionA.tokens.accessToken}` },
      payload: { profilePic: 'pic1' },
    });
    expect(avatarRes.statusCode).toBe(200);
    expect(avatarRes.json<{ user: { profilePic: string } }>().user.profilePic).toBe('pic1');

    // Wrong current password rejected
    const wrongCurrentRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${sessionA.tokens.accessToken}` },
      payload: {
        currentPassword: 'NotThePassword!1',
        newPassword: 'UpdatedPassword!2',
      },
    });
    expect(wrongCurrentRes.statusCode).toBe(401);

    // Change password keeping session A's refresh token family, revoking session B
    const pwChangeRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${sessionA.tokens.accessToken}` },
      payload: {
        currentPassword: 'InitialPassword!1',
        newPassword: 'UpdatedPassword!2',
        currentRefreshToken: sessionA.tokens.refreshToken,
      },
    });
    expect(pwChangeRes.statusCode).toBe(200);
    expect(
      pwChangeRes.json<{ revokedSessionsCount: number }>().revokedSessionsCount,
    ).toBeGreaterThanOrEqual(1);

    // Session B refresh must now fail
    const revokedB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: sessionB.tokens.refreshToken },
    });
    expect(revokedB.statusCode).toBe(401);

    // Session A refresh still works
    const keptA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: sessionA.tokens.refreshToken },
    });
    expect(keptA.statusCode).toBe(200);
    const rotatedAToken = keptA.json<{ tokens: { refreshToken: string } }>().tokens.refreshToken;

    // Logout with allDevices: true revokes the remaining family
    const logoutAllRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${sessionA.tokens.accessToken}` },
      payload: { allDevices: true },
    });
    expect(logoutAllRes.statusCode).toBe(200);

    const refreshAfterLogout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rotatedAToken },
    });
    expect(refreshAfterLogout.statusCode).toBe(401);
  });

  it('enforces per-route auth rate limiting, global 1 MiB JSON cap, and OpenAPI schema generation', async () => {
    const rateApp = await buildApp({
      env: createTestEnv({ TRUST_PROXY: 'true' }),
      db,
      checkDatabase: () => pingDatabase(pool),
    });

    try {
      for (let i = 0; i < 10; i += 1) {
        const res = await rateApp.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          headers: { 'x-forwarded-for': '198.51.100.42' },
          payload: { email: 'rate@eva.edu', password: 'WrongPassword!1' },
        });
        expect(res.statusCode).toBe(401);
      }

      const throttledRes = await rateApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': '198.51.100.42' },
        payload: { email: 'rate@eva.edu', password: 'WrongPassword!1' },
      });
      expect(throttledRes.statusCode).toBe(429);
      expect(throttledRes.json<{ error: { code: string } }>().error.code).toBe(
        'RATE_LIMIT_EXCEEDED',
      );

      // Verify global 1 MiB JSON cap wasn't raised by multipart plugin registration
      const largeJsonRes = await rateApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: {
          'x-forwarded-for': '198.51.100.99',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          email: 'big@eva.edu',
          password: 'x'.repeat(1_200_000),
        }),
      });
      expect(largeJsonRes.statusCode).toBe(413);
      expect(largeJsonRes.json<{ error: { code: string } }>().error.code).toBe('PAYLOAD_TOO_LARGE');

      // Verify OpenAPI 3.1 spec generation works cleanly across all M3 routes
      const specRes = await rateApp.inject({
        method: 'GET',
        url: '/docs/json',
      });
      expect(specRes.statusCode).toBe(200);
      const spec = specRes.json<{ paths: Record<string, unknown> }>();
      expect(spec.paths['/api/v1/auth/register']).toBeDefined();
      expect(spec.paths['/api/v1/auth/login']).toBeDefined();
      expect(spec.paths['/api/v1/auth/refresh']).toBeDefined();
      expect(spec.paths['/api/v1/auth/logout']).toBeDefined();
      expect(spec.paths['/api/v1/auth/me']).toBeDefined();
      expect(spec.paths['/api/v1/admin/media/products']).toBeDefined();
      expect(spec.paths['/api/v1/admin/media/products/{filename}']).toBeDefined();
    } finally {
      await rateApp.close();
    }
  });
});
