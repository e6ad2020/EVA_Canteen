import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import { auditLogs, users } from '../../src/infra/db/schema/index.js';
import { LocalDiskMediaStorage } from '../../src/infra/storage/local-disk-media.storage.js';
import { MAX_IMAGE_BYTES } from '../../src/modules/media/image-processor.js';
import { hashScryptPassword } from '../../src/shared/security/password.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
const TEST_ACCESS_SECRET = 'media-integration-access-secret-over-32-chars';
const TEST_REFRESH_SECRET = 'media-integration-refresh-secret-over-32-chars';

function createTestEnv(uploadsDir: string): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: process.env.DATABASE_SSL ?? 'disable',
    JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
    MEDIA_STORAGE_DRIVER: 'local',
    LOCAL_UPLOADS_DIR: uploadsDir,
    ENABLE_SWAGGER: 'true',
  });
}

function buildMultipartPayload(
  fieldName: string,
  filename: string,
  mimeType: string,
  content: Buffer,
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----eva-multipart-${crypto.randomUUID()}`;
  const headerPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8',
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');

  return {
    payload: Buffer.concat([headerPart, content, footerPart]),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
  };
}

describe.runIf(Boolean(databaseUrl))('Media RBAC, sanitization & storage integration', () => {
  let pool: pg.Pool;
  let db: DbClient;
  let app: FastifyInstance;
  let uploadsDir: string;
  let studentToken = '';
  let staffToken = '';
  let adminToken = '';
  const createdUserIds: string[] = [];

  async function createAndLoginUser(role: 'student' | 'staff' | 'admin'): Promise<string> {
    const email = `m3-media-${role}-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const password = `MediaPass!${role}1`;
    const passwordHash = await hashScryptPassword(password);

    const inserted = await db
      .insert(users)
      .values({
        email,
        passwordHash,
        role,
        isActive: true,
        balanceMinor: 0,
      })
      .returning({ id: users.id });

    const id = inserted[0]?.id;
    if (!id) {
      throw new Error('Failed to seed media test user');
    }
    createdUserIds.push(id);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
    if (loginRes.statusCode !== 200) {
      throw new Error(`Failed login for ${role}: ${String(loginRes.statusCode)}`);
    }
    return loginRes.json<{ tokens: { accessToken: string } }>().tokens.accessToken;
  }

  beforeAll(async () => {
    uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eva-media-it-'));
    pool = createDbPool(databaseUrl);
    db = createDbClient(pool);
    await runMigrations(pool);

    app = await buildApp({
      env: createTestEnv(uploadsDir),
      db,
      mediaStorage: new LocalDiskMediaStorage({ uploadsDir }),
      checkDatabase: () => pingDatabase(pool),
    });

    studentToken = await createAndLoginUser('student');
    staffToken = await createAndLoginUser('staff');
    adminToken = await createAndLoginUser('admin');
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
    await pool.end();
    await fs.rm(uploadsDir, { recursive: true, force: true });
  });

  it('enforces admin-only RBAC on product image upload and deletion', async () => {
    const png = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 50, b: 20 } },
    })
      .png()
      .toBuffer();

    const unauthReq = buildMultipartPayload('file', 'burger.png', 'image/png', png);
    const unauthRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: unauthReq.headers,
      payload: unauthReq.payload,
    });
    expect(unauthRes.statusCode).toBe(401);

    for (const [roleLabel, token] of [
      ['student', studentToken],
      ['staff', staffToken],
    ] as const) {
      const forbiddenReq = buildMultipartPayload('file', `${roleLabel}.png`, 'image/png', png);
      const forbiddenRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/media/products',
        headers: {
          ...forbiddenReq.headers,
          authorization: `Bearer ${token}`,
        },
        payload: forbiddenReq.payload,
      });
      expect(forbiddenRes.statusCode).toBe(403);
    }

    const adminReq = buildMultipartPayload('file', 'burger.png', 'image/png', png);
    const adminRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...adminReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: adminReq.payload,
    });
    expect(adminRes.statusCode).toBe(201);

    const body = adminRes.json<{
      key: string;
      url: string;
      contentType: string;
      sizeBytes: number;
      width: number;
      height: number;
    }>();
    expect(body.key).toMatch(/^products\/[0-9a-f-]+\.webp$/);
    expect(body.url).toBe(`/uploads/${body.key}`);
    expect(body.contentType).toBe('image/webp');
    expect(body.width).toBe(64);
    expect(body.height).toBe(64);

    // Public read returns sanitized WebP with nosniff
    const fetchRes = await app.inject({
      method: 'GET',
      url: body.url,
    });
    expect(fetchRes.statusCode).toBe(200);
    expect(fetchRes.headers['content-type']).toBe('image/webp');
    expect(fetchRes.headers['x-content-type-options']).toBe('nosniff');

    // Student cannot delete uploaded image
    const filename = body.key.slice('products/'.length);
    const studentDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/media/products/${filename}`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(studentDeleteRes.statusCode).toBe(403);

    // Admin deletes uploaded image cleanly
    const adminDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/media/products/${filename}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminDeleteRes.statusCode).toBe(200);
    expect(adminDeleteRes.json()).toEqual({ deleted: true, key: body.key });

    // Deleted image is gone and second delete returns 404
    expect((await app.inject({ method: 'GET', url: body.url })).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/admin/media/products/${filename}`,
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('allows >1 MiB valid multipart uploads while blocking polyglots, SVG, non-multipart, >5 MiB payloads, and path traversal', async () => {
    // Valid noisy >1.1 MiB PNG proves multipart bypasses the 1 MiB JSON cap safely
    const width = 900;
    const height = 900;
    const rawRgb = crypto.randomBytes(width * height * 3);
    const largeValidPng = await sharp(rawRgb, {
      raw: { width, height, channels: 3 },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
    expect(largeValidPng.length).toBeGreaterThan(1_048_576);
    expect(largeValidPng.length).toBeLessThan(MAX_IMAGE_BYTES);

    const largeReq = buildMultipartPayload('file', 'large.png', 'image/png', largeValidPng);
    const largeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...largeReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: largeReq.payload,
    });
    expect(largeRes.statusCode).toBe(201);

    // Polyglot PNG + <script>
    const smallPng = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const polyglotReq = buildMultipartPayload(
      'file',
      'evil.png',
      'image/png',
      Buffer.concat([smallPng, Buffer.from('<script>alert(1)</script>')]),
    );
    const polyglotRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...polyglotReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: polyglotReq.payload,
    });
    expect(polyglotRes.statusCode).toBe(422);

    // Polyglot JPEG + PHP
    const smallJpg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const phpJpgReq = buildMultipartPayload(
      'file',
      'shell.jpg',
      'image/jpeg',
      Buffer.concat([smallJpg, Buffer.from('<?php echo 1; ?>')]),
    );
    const phpJpgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...phpJpgReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: phpJpgReq.payload,
    });
    expect(phpJpgRes.statusCode).toBe(422);

    // SVG spoofed as PNG MIME
    const svgReq = buildMultipartPayload(
      'file',
      'fake.png',
      'image/png',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    );
    const svgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...svgReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: svgReq.payload,
    });
    expect(svgRes.statusCode).toBe(422);

    // Non-multipart JSON request rejected with 415
    const jsonRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: { image: 'base64-not-allowed' },
    });
    expect(jsonRes.statusCode).toBe(415);

    // Over 5 MiB upload rejected with 413
    const oversizedReq = buildMultipartPayload(
      'file',
      'huge.png',
      'image/png',
      Buffer.alloc(MAX_IMAGE_BYTES + 256, 0x41),
    );
    const oversizedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: {
        ...oversizedReq.headers,
        authorization: `Bearer ${adminToken}`,
      },
      payload: oversizedReq.payload,
    });
    expect(oversizedRes.statusCode).toBe(413);

    // Path traversal on local GET returns 404
    const traversalRes = await app.inject({
      method: 'GET',
      url: '/uploads/products/..%2F..%2Fpackage.json',
    });
    expect(traversalRes.statusCode).toBe(404);
  });
});
