import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { buildApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDbClient, type DbClient } from '../../src/infra/db/client.js';
import { runMigrations } from '../../src/infra/db/migrate.js';
import { createDbPool, pingDatabase } from '../../src/infra/db/pool.js';
import {
  auditLogs,
  bundles,
  categories,
  products,
  translations,
  users,
} from '../../src/infra/db/schema/index.js';
import { seedDatabase } from '../../src/infra/db/seed.js';
import { LocalDiskMediaStorage } from '../../src/infra/storage/local-disk-media.storage.js';
import { hashScryptPassword } from '../../src/shared/security/password.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
const TEST_ACCESS_SECRET = 'catalog-integration-access-secret-over-32-chars';
const TEST_REFRESH_SECRET = 'catalog-integration-refresh-secret-over-32-chars';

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

async function createSamplePngBuffer(r = 120, g = 80, b = 40): Promise<Buffer> {
  return sharp({
    create: { width: 40, height: 40, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
}

function buildMultipartImage(
  filename: string,
  content: Buffer,
): {
  payload: Buffer;
  headers: Record<string, string>;
} {
  const boundary = `----eva-cat-${crypto.randomUUID()}`;
  const headerPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: image/png\r\n\r\n`,
    'utf8',
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    payload: Buffer.concat([headerPart, content, footerPart]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe.runIf(Boolean(databaseUrl))('Catalog, bootstrap ETag, settings & orphan cleanup', () => {
  let pool: pg.Pool;
  let db: DbClient;
  let app: FastifyInstance;
  let uploadsDir: string;
  let storage: LocalDiskMediaStorage;
  let adminToken = '';
  let studentToken = '';

  const createdUserIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdBundleIds: string[] = [];
  const createdTranslationKeys: string[] = [];

  async function createAndLoginUser(role: 'admin' | 'student'): Promise<string> {
    const email = `m4-cat-${role}-${crypto.randomUUID().slice(0, 8)}@eva.edu`;
    const password = `CatalogPass!${role}1`;
    const passwordHash = await hashScryptPassword(password);

    const inserted = await db
      .insert(users)
      .values({ email, passwordHash, role, isActive: true, balanceMinor: 0 })
      .returning({ id: users.id });
    const id = inserted[0]?.id;
    if (!id) throw new Error('Failed to insert test user');
    createdUserIds.push(id);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
    if (loginRes.statusCode !== 200) throw new Error('Failed test login');
    return loginRes.json<{ tokens: { accessToken: string } }>().tokens.accessToken;
  }

  beforeAll(async () => {
    uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eva-cat-it-'));
    storage = new LocalDiskMediaStorage({ uploadsDir });
    pool = createDbPool(databaseUrl);
    db = createDbClient(pool);
    await runMigrations(pool);
    await seedDatabase(db, { nodeEnv: 'development' });

    app = await buildApp({
      env: createTestEnv(uploadsDir),
      db,
      mediaStorage: storage,
      checkDatabase: () => pingDatabase(pool),
    });

    adminToken = await createAndLoginUser('admin');
    studentToken = await createAndLoginUser('student');
  });

  afterAll(async () => {
    // Ensure settings stay open & all payment methods enabled for subsequent suites
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        canteenOpen: true,
        paymentMethods: { cash: true, card: true, wallet: true },
        currencySymbol: 'L.E',
        currencySymbolAr: 'ج.م',
      },
    });

    if (createdBundleIds.length > 0) {
      await db.delete(bundles).where(inArray(bundles.id, createdBundleIds));
    }
    if (createdProductIds.length > 0) {
      await db.delete(products).where(inArray(products.id, createdProductIds));
    }
    if (createdCategoryIds.length > 0) {
      await db.delete(categories).where(inArray(categories.id, createdCategoryIds));
    }
    if (createdTranslationKeys.length > 0) {
      await db.delete(translations).where(inArray(translations.key, createdTranslationKeys));
    }
    if (createdUserIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }

    await app.close();
    await pool.end();
    await fs.rm(uploadsDir, { recursive: true, force: true });
  });

  it('serves /api/v1/bootstrap with ETag + 304 Not Modified and invalidates when settings change', async () => {
    const boot1 = await app.inject({ method: 'GET', url: '/api/v1/bootstrap' });
    expect(boot1.statusCode).toBe(200);
    const etag1 = boot1.headers['etag'];
    expect(typeof etag1).toBe('string');
    const body1 = boot1.json<{
      categories: Array<{ slug: string }>;
      products: Array<{ slug: string }>;
      settings: { catalogVersion: number; canteenOpen: boolean };
    }>();
    expect(body1.categories.length).toBeGreaterThanOrEqual(4);
    expect(body1.products.length).toBeGreaterThanOrEqual(16);

    const notModified = await app.inject({
      method: 'GET',
      url: '/api/v1/bootstrap',
      headers: { 'if-none-match': etag1 },
    });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.body).toBe('');

    // Student cannot mutate settings
    const forbiddenSettings = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { canteenOpen: false },
    });
    expect(forbiddenSettings.statusCode).toBe(403);

    // Disabling all payment methods fails with 422
    const noPayRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { paymentMethods: { cash: false, card: false, wallet: false } },
    });
    expect(noPayRes.statusCode).toBe(422);

    // Admin updates settings -> bumps catalogVersion and rotates ETag
    const updateRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { canteenOpen: false, currencySymbol: 'EGP' },
    });
    expect(updateRes.statusCode).toBe(200);
    const updatedSettings = updateRes.json<{
      settings: { canteenOpen: boolean; currencySymbol: string; catalogVersion: number };
    }>().settings;
    expect(updatedSettings.canteenOpen).toBe(false);
    expect(updatedSettings.currencySymbol).toBe('EGP');
    expect(updatedSettings.catalogVersion).toBeGreaterThan(body1.settings.catalogVersion);

    const boot2 = await app.inject({
      method: 'GET',
      url: '/api/v1/bootstrap',
      headers: { 'if-none-match': etag1 },
    });
    expect(boot2.statusCode).toBe(200);
    expect(boot2.headers['etag']).not.toBe(etag1);
  });

  it('supports category/product/bundle CRUD and best-effort orphan media cleanup on replace and delete', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const catSlug = `m4cat-${suffix}`;
    const prodSlug = `m4prod-${suffix}`;
    const bundleSlug = `m4bundle-${suffix}`;

    // Create category
    const catRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug: catSlug,
        nameKey: `cat_${suffix}`,
        displayOrder: 99,
        translations: { en: 'Smoothies', ar: 'سموذي' },
      },
    });
    expect(catRes.statusCode).toBe(201);
    const catId = catRes.json<{ category: { id: string } }>().category.id;
    createdCategoryIds.push(catId);
    createdTranslationKeys.push(`cat_${suffix}`);

    // Upload image 1 and image 2
    const upload1Req = buildMultipartImage('img1.png', await createSamplePngBuffer(200, 10, 10));
    const upload1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: { ...upload1Req.headers, authorization: `Bearer ${adminToken}` },
      payload: upload1Req.payload,
    });
    expect(upload1Res.statusCode).toBe(201);
    const img1 = upload1Res.json<{ key: string; url: string }>();

    const upload2Req = buildMultipartImage('img2.png', await createSamplePngBuffer(10, 200, 10));
    const upload2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/media/products',
      headers: { ...upload2Req.headers, authorization: `Bearer ${adminToken}` },
      payload: upload2Req.payload,
    });
    expect(upload2Res.statusCode).toBe(201);
    const img2 = upload2Res.json<{ key: string; url: string }>();

    // Create product with img1
    const prodRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug: prodSlug,
        categoryId: catId,
        nameKey: `pname_${suffix}`,
        descriptionKey: `pdesc_${suffix}`,
        priceMinor: 3500,
        quantity: 12,
        isUnlimited: false,
        imageUrl: img1.url,
        translations: {
          nameEn: 'Berry Smoothie',
          nameAr: 'سموذي توت',
          descriptionEn: 'Fresh berries',
          descriptionAr: 'توت طازج',
        },
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const prodId = prodRes.json<{ product: { id: string; price: number } }>().product.id;
    createdProductIds.push(prodId);
    createdTranslationKeys.push(`pname_${suffix}`, `pdesc_${suffix}`);

    // Deleting non-empty category must fail with 409 CATEGORY_NOT_EMPTY
    const nonEmptyDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/categories/${catId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(nonEmptyDelete.statusCode).toBe(409);
    expect(nonEmptyDelete.json<{ error: { code: string } }>().error.code).toBe(
      'CATEGORY_NOT_EMPTY',
    );

    // Replace product image img1 -> img2 -> img1 must be cleaned up asynchronously/best-effort
    const replaceImgRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/products/${prodId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { imageUrl: img2.url },
    });
    expect(replaceImgRes.statusCode).toBe(200);

    // Wait one tick for fire-and-forget post-commit cleanup
    await new Promise((resolve) => setTimeout(resolve, 40));
    await expect(storage.readProductImage(img1.key.slice('products/'.length))).resolves.toBeNull();
    await expect(
      storage.readProductImage(img2.key.slice('products/'.length)),
    ).resolves.not.toBeNull();

    // Create & update bundle
    const bundleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/bundles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug: bundleSlug,
        nameKey: `bname_${suffix}`,
        descriptionKey: `bdesc_${suffix}`,
        discountPercent: 10,
        isSuggestion: false,
        items: [{ productId: prodId, requiredQuantity: 2 }],
      },
    });
    expect(bundleRes.statusCode).toBe(201);
    const bundleId = bundleRes.json<{ bundle: { id: string } }>().bundle.id;
    createdBundleIds.push(bundleId);

    const deleteBundleRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/bundles/${bundleId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteBundleRes.statusCode).toBe(200);

    // Simulate storage delete error on product deletion -> DB delete must still succeed 200!
    const deleteSpy = vi
      .spyOn(storage, 'deleteByKey')
      .mockRejectedValueOnce(new Error('Simulated transient storage outage'));

    const deleteProdRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/products/${prodId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteProdRes.statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(deleteSpy).toHaveBeenCalledWith(img2.key);
    deleteSpy.mockRestore();

    // Now category is empty -> delete succeeds
    const deleteCatRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/categories/${catId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteCatRes.statusCode).toBe(200);
  });

  it('exports config and validates dryRun + live config import safely', async () => {
    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/config/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(exportRes.statusCode).toBe(200);
    const exported = exportRes.json<{
      version: number;
      categories: Array<{
        slug: string;
        nameKey: string;
        displayOrder: number;
        isArchive: boolean;
      }>;
      products: Array<{
        slug: string;
        categorySlug: string | null;
        nameKey: string;
        descriptionKey: string;
        priceMinor: number;
        quantity: number;
        isUnlimited: boolean;
        displayOrder: number;
        imageUrl: string;
        isArchived: boolean;
      }>;
      bundles: Array<{
        slug: string;
        nameKey: string;
        descriptionKey: string;
        discountPercent: number;
        isSuggestion: boolean;
        isActive: boolean;
        displayOrder: number;
        items: Array<{ productSlug: string; requiredQuantity: number; displayOrder: number }>;
      }>;
      translations: Array<{ key: string; en: string; ar: string }>;
    }>();
    expect(exported.version).toBe(1);

    // Invalid bundle referencing unknown productSlug rejected with 422
    const invalidImport = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/config/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        dryRun: true,
        categories: exported.categories,
        products: exported.products,
        bundles: [
          ...exported.bundles,
          {
            slug: 'bad-import-bundle',
            nameKey: 'k1',
            descriptionKey: 'k2',
            discountPercent: 10,
            isSuggestion: false,
            isActive: true,
            displayOrder: 99,
            items: [{ productSlug: 'does-not-exist', requiredQuantity: 1, displayOrder: 0 }],
          },
        ],
        translations: exported.translations,
      },
    });
    expect(invalidImport.statusCode).toBe(422);

    // Valid dryRun succeeds without changing DB
    const dryRunRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/config/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        dryRun: true,
        categories: exported.categories,
        products: exported.products,
        bundles: exported.bundles,
        translations: exported.translations,
      },
    });
    expect(dryRunRes.statusCode).toBe(200);
    expect(dryRunRes.json<{ dryRun: boolean; applied: boolean }>().applied).toBe(false);

    // Live idempotent re-import preserves seeded catalog cleanly
    const liveImportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/config/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        dryRun: false,
        categories: exported.categories,
        products: exported.products,
        bundles: exported.bundles,
        translations: exported.translations,
      },
    });
    expect(liveImportRes.statusCode).toBe(200);
    expect(liveImportRes.json<{ applied: boolean; catalogVersion: number | null }>().applied).toBe(
      true,
    );
  });
});
