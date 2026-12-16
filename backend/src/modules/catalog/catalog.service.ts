import crypto from 'node:crypto';
import { asc, eq, inArray, notInArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import type { DbClient } from '../../infra/db/client.js';
import {
  auditLogs,
  bundleItems,
  bundles,
  categories,
  products,
  translations,
} from '../../infra/db/schema/index.js';
import { PRODUCT_MEDIA_KEY_PATTERN } from '../../infra/storage/media-storage.port.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import type { DomainEventBus } from '../../shared/events/event-bus.js';
import type { DbTransaction } from '../../shared/http/idempotency.js';
import { fromMinorUnits } from '../../shared/money.js';
import type { RequestContext } from '../auth/auth.types.js';
import type { MediaService } from '../media/media.service.js';
import type { DbExecutor, SettingsService } from '../settings/settings.service.js';
import type {
  BootstrapResponseDto,
  BundleDto,
  CategoryDto,
  ConfigExportDto,
  ConfigImportBody,
  ConfigImportResponseDto,
  CreateBundleBody,
  CreateCategoryBody,
  CreateProductBody,
  ProductDto,
  UpdateBundleBody,
  UpdateCategoryBody,
  UpdateProductBody,
} from './catalog.schemas.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function extractPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  if ('code' in err && typeof err.code === 'string') {
    return err.code;
  }
  if ('cause' in err) {
    return extractPgErrorCode(err.cause);
  }
  return undefined;
}

function normalizeSlug(raw: string, fieldName = 'slug'): string {
  const normalized = raw.trim().toLowerCase();
  if (!SLUG_PATTERN.test(normalized)) {
    throw new ValidationError(
      `${fieldName} must be lowercase alphanumeric hyphen-separated (e.g. "cheese-pizza").`,
    );
  }
  return normalized;
}

function assertSafeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (trimmed.startsWith('/uploads/')) {
    const key = trimmed.slice('/uploads/'.length);
    if (PRODUCT_MEDIA_KEY_PATTERN.test(key)) {
      return trimmed;
    }
    throw new ValidationError('Local imageUrl must match /uploads/products/<uuid>.webp.');
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.host) {
      throw new ValidationError('External imageUrl must use HTTPS.');
    }
    return trimmed;
  } catch (err) {
    if (err instanceof ValidationError) {
      throw err;
    }
    throw new ValidationError(
      'imageUrl must be empty, /uploads/products/<uuid>.webp, or an HTTPS URL.',
    );
  }
}

export interface CatalogServiceDeps {
  db: DbClient | null;
  settingsService: SettingsService;
  mediaService: MediaService;
  eventBus: DomainEventBus;
  logger?: Pick<FastifyBaseLogger, 'warn' | 'error'>;
}

export class CatalogService {
  private readonly db: DbClient | null;
  private readonly settingsService: SettingsService;
  private readonly mediaService: MediaService;
  private readonly eventBus: DomainEventBus;
  private readonly logger?: Pick<FastifyBaseLogger, 'warn' | 'error'>;

  constructor(deps: CatalogServiceDeps) {
    this.db = deps.db;
    this.settingsService = deps.settingsService;
    this.mediaService = deps.mediaService;
    this.eventBus = deps.eventBus;
    this.logger = deps.logger;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  private cleanupOrphanBestEffort(imageUrl: string | null | undefined): void {
    if (!imageUrl) {
      return;
    }
    void this.mediaService.cleanupOrphanedProductImage(imageUrl).catch((err: unknown) => {
      this.logger?.warn({ err, event: 'orphan_media_cleanup_failed', imageUrl });
    });
  }

  async getBootstrap(): Promise<{ payload: BootstrapResponseDto; etag: string }> {
    const db = this.requireDb();
    const [catRows, prodRows, bundleRows, bundleItemRows, transRows, settings] = await Promise.all([
      db.select().from(categories).orderBy(asc(categories.displayOrder), asc(categories.slug)),
      db.select().from(products).orderBy(asc(products.displayOrder), asc(products.slug)),
      db.select().from(bundles).orderBy(asc(bundles.displayOrder), asc(bundles.slug)),
      db
        .select()
        .from(bundleItems)
        .orderBy(asc(bundleItems.displayOrder), asc(bundleItems.productId)),
      db.select().from(translations).orderBy(asc(translations.key)),
      this.settingsService.getSettings(db),
    ]);

    const categorySlugById = new Map<string, string>();
    const productIdsByCategoryId = new Map<string, string[]>();
    for (const cat of catRows) {
      categorySlugById.set(cat.id, cat.slug);
      productIdsByCategoryId.set(cat.id, []);
    }

    const productSlugById = new Map<string, string>();
    const productDtos: ProductDto[] = prodRows.map((p) => {
      productSlugById.set(p.id, p.slug);
      if (p.categoryId) {
        const list = productIdsByCategoryId.get(p.categoryId);
        if (list) {
          list.push(p.id);
        }
      }
      return {
        id: p.id,
        slug: p.slug,
        categoryId: p.categoryId,
        categorySlug: p.categoryId ? (categorySlugById.get(p.categoryId) ?? null) : null,
        nameKey: p.nameKey,
        descriptionKey: p.descriptionKey,
        priceMinor: p.priceMinor,
        price: fromMinorUnits(p.priceMinor),
        quantity: p.quantity,
        isUnlimited: p.isUnlimited,
        displayOrder: p.displayOrder,
        imageUrl: p.imageUrl,
        isArchived: p.isArchived,
      };
    });

    const categoryDtos: CategoryDto[] = catRows.map((c) => ({
      id: c.id,
      slug: c.slug,
      nameKey: c.nameKey,
      displayOrder: c.displayOrder,
      isArchive: c.isArchive,
      productIds: productIdsByCategoryId.get(c.id) ?? [],
    }));

    const itemsByBundleId = new Map<string, BundleDto['items']>();
    for (const bi of bundleItemRows) {
      const slug = productSlugById.get(bi.productId);
      if (!slug) {
        continue;
      }
      const list = itemsByBundleId.get(bi.bundleId) ?? [];
      list.push({
        productId: bi.productId,
        productSlug: slug,
        requiredQuantity: bi.requiredQuantity,
        displayOrder: bi.displayOrder,
      });
      itemsByBundleId.set(bi.bundleId, list);
    }

    const bundleDtos: BundleDto[] = bundleRows.map((b) => {
      const items = itemsByBundleId.get(b.id) ?? [];
      return {
        id: b.id,
        slug: b.slug,
        nameKey: b.nameKey,
        descriptionKey: b.descriptionKey,
        discountPercent: b.discountPercent,
        isSuggestion: b.isSuggestion,
        isActive: b.isActive,
        displayOrder: b.displayOrder,
        itemIds: items.map((i) => i.productId),
        items,
      };
    });

    const translationRecord: Record<string, { en: string; ar: string }> = {};
    for (const tr of transRows) {
      translationRecord[tr.key] = { en: tr.en, ar: tr.ar };
    }

    const payload: BootstrapResponseDto = {
      categories: categoryDtos,
      products: productDtos,
      bundles: bundleDtos,
      translations: translationRecord,
      settings,
    };

    const digest = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex')
      .slice(0, 16);
    const etag = `W/"v${String(settings.catalogVersion)}-${digest}"`;

    return { payload, etag };
  }

  private async loadCategoryDto(executor: DbExecutor, categoryId: string): Promise<CategoryDto> {
    const [catRows, prodRows] = await Promise.all([
      executor.select().from(categories).where(eq(categories.id, categoryId)).limit(1),
      executor
        .select({ id: products.id })
        .from(products)
        .where(eq(products.categoryId, categoryId))
        .orderBy(asc(products.displayOrder), asc(products.slug)),
    ]);
    const cat = catRows[0];
    if (!cat) {
      throw new NotFoundError('Category not found.', 'CATEGORY_NOT_FOUND');
    }
    return {
      id: cat.id,
      slug: cat.slug,
      nameKey: cat.nameKey,
      displayOrder: cat.displayOrder,
      isArchive: cat.isArchive,
      productIds: prodRows.map((p) => p.id),
    };
  }

  private async loadProductDto(executor: DbExecutor, productId: string): Promise<ProductDto> {
    const prodRows = await executor
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    const prod = prodRows[0];
    if (!prod) {
      throw new NotFoundError('Product not found.', 'PRODUCT_NOT_FOUND');
    }

    let categorySlug: string | null = null;
    if (prod.categoryId) {
      const catRows = await executor
        .select({ slug: categories.slug })
        .from(categories)
        .where(eq(categories.id, prod.categoryId))
        .limit(1);
      categorySlug = catRows[0]?.slug ?? null;
    }

    return {
      id: prod.id,
      slug: prod.slug,
      categoryId: prod.categoryId,
      categorySlug,
      nameKey: prod.nameKey,
      descriptionKey: prod.descriptionKey,
      priceMinor: prod.priceMinor,
      price: fromMinorUnits(prod.priceMinor),
      quantity: prod.quantity,
      isUnlimited: prod.isUnlimited,
      displayOrder: prod.displayOrder,
      imageUrl: prod.imageUrl,
      isArchived: prod.isArchived,
    };
  }

  private async loadBundleDto(executor: DbExecutor, bundleId: string): Promise<BundleDto> {
    const bundleRows = await executor
      .select()
      .from(bundles)
      .where(eq(bundles.id, bundleId))
      .limit(1);
    const bundle = bundleRows[0];
    if (!bundle) {
      throw new NotFoundError('Bundle not found.', 'BUNDLE_NOT_FOUND');
    }

    const itemRows = await executor
      .select({
        productId: bundleItems.productId,
        requiredQuantity: bundleItems.requiredQuantity,
        displayOrder: bundleItems.displayOrder,
        productSlug: products.slug,
      })
      .from(bundleItems)
      .innerJoin(products, eq(bundleItems.productId, products.id))
      .where(eq(bundleItems.bundleId, bundleId))
      .orderBy(asc(bundleItems.displayOrder), asc(bundleItems.productId));

    return {
      id: bundle.id,
      slug: bundle.slug,
      nameKey: bundle.nameKey,
      descriptionKey: bundle.descriptionKey,
      discountPercent: bundle.discountPercent,
      isSuggestion: bundle.isSuggestion,
      isActive: bundle.isActive,
      displayOrder: bundle.displayOrder,
      itemIds: itemRows.map((i) => i.productId),
      items: itemRows,
    };
  }

  private async upsertTranslation(
    tx: DbTransaction,
    key: string,
    en: string,
    ar: string,
  ): Promise<void> {
    const now = new Date();
    await tx
      .insert(translations)
      .values({ key, en, ar, extraLanguages: {}, updatedAt: now })
      .onConflictDoUpdate({
        target: translations.key,
        set: { en, ar, updatedAt: now },
      });
  }

  async createCategory(
    input: CreateCategoryBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<CategoryDto> {
    const slug = normalizeSlug(input.slug);
    const db = this.requireDb();

    try {
      const { category, catalogVersion } = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(categories)
          .values({
            slug,
            nameKey: input.nameKey.trim(),
            displayOrder: input.displayOrder,
            isArchive: input.isArchive,
          })
          .returning();

        const created = inserted[0];
        if (!created) {
          throw new Error('Failed to create category.');
        }

        if (input.translations) {
          await this.upsertTranslation(
            tx,
            created.nameKey,
            input.translations.en.trim(),
            (input.translations.ar ?? input.translations.en).trim(),
          );
        }

        const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
        await tx.insert(auditLogs).values({
          actorUserId,
          action: 'catalog.category_created',
          entityType: 'category',
          entityId: created.id,
          metadata: { slug: created.slug },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        return {
          category: {
            id: created.id,
            slug: created.slug,
            nameKey: created.nameKey,
            displayOrder: created.displayOrder,
            isArchive: created.isArchive,
            productIds: [],
          },
          catalogVersion: version,
        };
      });

      this.eventBus.emit('catalog.version_changed', {
        version: catalogVersion,
        reason: 'category_created',
      });
      return category;
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new ConflictError(`Category slug "${slug}" already exists.`, 'CATEGORY_SLUG_EXISTS');
      }
      throw err;
    }
  }

  async updateCategory(
    categoryId: string,
    input: UpdateCategoryBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<CategoryDto> {
    if (
      input.nameKey === undefined &&
      input.displayOrder === undefined &&
      input.isArchive === undefined &&
      input.translations === undefined
    ) {
      throw new ValidationError('Provide at least one category field to update.');
    }

    const db = this.requireDb();
    const { category, catalogVersion } = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, categoryId))
        .limit(1);
      const current = existing[0];
      if (!current) {
        throw new NotFoundError('Category not found.', 'CATEGORY_NOT_FOUND');
      }

      const nextNameKey = input.nameKey !== undefined ? input.nameKey.trim() : current.nameKey;
      await tx
        .update(categories)
        .set({
          nameKey: nextNameKey,
          displayOrder: input.displayOrder ?? current.displayOrder,
          isArchive: input.isArchive ?? current.isArchive,
          updatedAt: new Date(),
        })
        .where(eq(categories.id, categoryId));

      if (input.translations) {
        await this.upsertTranslation(
          tx,
          nextNameKey,
          input.translations.en.trim(),
          (input.translations.ar ?? input.translations.en).trim(),
        );
      }

      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.category_updated',
        entityType: 'category',
        entityId: categoryId,
        metadata: { slug: current.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      const dto = await this.loadCategoryDto(tx, categoryId);
      return { category: dto, catalogVersion: version };
    });

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'category_updated',
    });
    return category;
  }

  async deleteCategory(
    categoryId: string,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<{ deleted: true; id: string }> {
    const db = this.requireDb();
    const { catalogVersion } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, categoryId))
        .for('update');
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundError('Category not found.', 'CATEGORY_NOT_FOUND');
      }
      if (existing.isArchive) {
        throw new ConflictError(
          'Archive category cannot be deleted.',
          'ARCHIVE_CATEGORY_PROTECTED',
        );
      }

      const assigned = await tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.categoryId, categoryId))
        .limit(1);
      if (assigned.length > 0) {
        throw new ConflictError(
          'Category still has products assigned. Reassign or remove products first.',
          'CATEGORY_NOT_EMPTY',
        );
      }

      await tx.delete(categories).where(eq(categories.id, categoryId));
      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);

      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.category_deleted',
        entityType: 'category',
        entityId: categoryId,
        metadata: { slug: existing.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { catalogVersion: version };
    });

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'category_deleted',
    });
    return { deleted: true, id: categoryId };
  }

  async reorderCategories(
    categoryIds: readonly string[],
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<CategoryDto[]> {
    const uniqueIds = new Set(categoryIds);
    if (uniqueIds.size !== categoryIds.length) {
      throw new ValidationError('categoryIds must not contain duplicates.');
    }

    const db = this.requireDb();
    const { reordered, catalogVersion } = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(inArray(categories.id, [...uniqueIds]));
      if (existing.length !== uniqueIds.size) {
        throw new NotFoundError('One or more categoryIds do not exist.', 'CATEGORY_NOT_FOUND');
      }

      const now = new Date();
      for (let idx = 0; idx < categoryIds.length; idx += 1) {
        const id = categoryIds[idx];
        if (!id) continue;
        await tx
          .update(categories)
          .set({ displayOrder: idx, updatedAt: now })
          .where(eq(categories.id, id));
      }

      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.categories_reordered',
        entityType: 'category',
        entityId: 'order',
        metadata: { categoryIds },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      const allCats = await tx
        .select()
        .from(categories)
        .orderBy(asc(categories.displayOrder), asc(categories.slug));
      const allProds = await tx
        .select({ id: products.id, categoryId: products.categoryId })
        .from(products)
        .orderBy(asc(products.displayOrder), asc(products.slug));

      const prodIdsByCat = new Map<string, string[]>();
      for (const p of allProds) {
        if (p.categoryId) {
          const list = prodIdsByCat.get(p.categoryId) ?? [];
          list.push(p.id);
          prodIdsByCat.set(p.categoryId, list);
        }
      }

      return {
        reordered: allCats.map((c) => ({
          id: c.id,
          slug: c.slug,
          nameKey: c.nameKey,
          displayOrder: c.displayOrder,
          isArchive: c.isArchive,
          productIds: prodIdsByCat.get(c.id) ?? [],
        })),
        catalogVersion: version,
      };
    });

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'categories_reordered',
    });
    return reordered;
  }

  async createProduct(
    input: CreateProductBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<ProductDto> {
    const slug = normalizeSlug(input.slug);
    const safeImageUrl = assertSafeImageUrl(input.imageUrl);
    const db = this.requireDb();

    try {
      const { product, catalogVersion } = await db.transaction(async (tx) => {
        if (input.categoryId) {
          const catRows = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.id, input.categoryId))
            .limit(1);
          if (catRows.length === 0) {
            throw new NotFoundError('Referenced category was not found.', 'CATEGORY_NOT_FOUND');
          }
        }

        const inserted = await tx
          .insert(products)
          .values({
            slug,
            categoryId: input.categoryId ?? null,
            nameKey: input.nameKey.trim(),
            descriptionKey: input.descriptionKey.trim(),
            priceMinor: input.priceMinor,
            quantity: input.quantity,
            isUnlimited: input.isUnlimited,
            displayOrder: input.displayOrder,
            imageUrl: safeImageUrl,
            isArchived: input.isArchived,
          })
          .returning();

        const created = inserted[0];
        if (!created) {
          throw new Error('Failed to create product.');
        }

        if (input.translations) {
          await this.upsertTranslation(
            tx,
            created.nameKey,
            input.translations.nameEn.trim(),
            (input.translations.nameAr ?? input.translations.nameEn).trim(),
          );
          if (input.translations.descriptionEn !== undefined) {
            await this.upsertTranslation(
              tx,
              created.descriptionKey,
              input.translations.descriptionEn.trim(),
              (input.translations.descriptionAr ?? input.translations.descriptionEn).trim(),
            );
          }
        }

        const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
        await tx.insert(auditLogs).values({
          actorUserId,
          action: 'catalog.product_created',
          entityType: 'product',
          entityId: created.id,
          metadata: { slug: created.slug, priceMinor: created.priceMinor },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        const dto = await this.loadProductDto(tx, created.id);
        return { product: dto, catalogVersion: version };
      });

      this.eventBus.emit('catalog.version_changed', {
        version: catalogVersion,
        reason: 'product_created',
      });
      return product;
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new ConflictError(`Product slug "${slug}" already exists.`, 'PRODUCT_SLUG_EXISTS');
      }
      throw err;
    }
  }

  async updateProduct(
    productId: string,
    input: UpdateProductBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<ProductDto> {
    if (
      input.categoryId === undefined &&
      input.nameKey === undefined &&
      input.descriptionKey === undefined &&
      input.priceMinor === undefined &&
      input.quantity === undefined &&
      input.isUnlimited === undefined &&
      input.displayOrder === undefined &&
      input.imageUrl === undefined &&
      input.isArchived === undefined &&
      input.translations === undefined
    ) {
      throw new ValidationError('Provide at least one product field to update.');
    }

    const nextSafeImageUrl =
      input.imageUrl !== undefined ? assertSafeImageUrl(input.imageUrl) : undefined;
    const db = this.requireDb();

    const result = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .for('update');
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundError('Product not found.', 'PRODUCT_NOT_FOUND');
      }

      if (input.categoryId !== undefined && input.categoryId !== null) {
        const catRows = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.id, input.categoryId))
          .limit(1);
        if (catRows.length === 0) {
          throw new NotFoundError('Referenced category was not found.', 'CATEGORY_NOT_FOUND');
        }
      }

      const nextNameKey = input.nameKey !== undefined ? input.nameKey.trim() : existing.nameKey;
      const nextDescKey =
        input.descriptionKey !== undefined ? input.descriptionKey.trim() : existing.descriptionKey;
      const nextQuantity = input.quantity ?? existing.quantity;
      const nextUnlimited = input.isUnlimited ?? existing.isUnlimited;

      await tx
        .update(products)
        .set({
          categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
          nameKey: nextNameKey,
          descriptionKey: nextDescKey,
          priceMinor: input.priceMinor ?? existing.priceMinor,
          quantity: nextQuantity,
          isUnlimited: nextUnlimited,
          displayOrder: input.displayOrder ?? existing.displayOrder,
          imageUrl: nextSafeImageUrl ?? existing.imageUrl,
          isArchived: input.isArchived ?? existing.isArchived,
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId));

      if (input.translations) {
        await this.upsertTranslation(
          tx,
          nextNameKey,
          input.translations.nameEn.trim(),
          (input.translations.nameAr ?? input.translations.nameEn).trim(),
        );
        if (input.translations.descriptionEn !== undefined) {
          await this.upsertTranslation(
            tx,
            nextDescKey,
            input.translations.descriptionEn.trim(),
            (input.translations.descriptionAr ?? input.translations.descriptionEn).trim(),
          );
        }
      }

      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.product_updated',
        entityType: 'product',
        entityId: productId,
        metadata: { slug: existing.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      const dto = await this.loadProductDto(tx, productId);
      const replacedImageUrl =
        nextSafeImageUrl !== undefined &&
        existing.imageUrl.length > 0 &&
        existing.imageUrl !== nextSafeImageUrl
          ? existing.imageUrl
          : null;
      const stockChanged =
        nextQuantity !== existing.quantity || nextUnlimited !== existing.isUnlimited;

      return {
        product: dto,
        catalogVersion: version,
        replacedImageUrl,
        stockChanged,
      };
    });

    if (result.replacedImageUrl) {
      this.cleanupOrphanBestEffort(result.replacedImageUrl);
    }
    if (result.stockChanged) {
      this.eventBus.emit('product.stock_changed', {
        productId: result.product.id,
        slug: result.product.slug,
        quantity: result.product.quantity,
        isUnlimited: result.product.isUnlimited,
      });
    }
    this.eventBus.emit('catalog.version_changed', {
      version: result.catalogVersion,
      reason: 'product_updated',
    });

    return result.product;
  }

  async deleteProduct(
    productId: string,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<{ deleted: true; id: string }> {
    const db = this.requireDb();
    const { previousImageUrl, catalogVersion } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .for('update');
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundError('Product not found.', 'PRODUCT_NOT_FOUND');
      }

      await tx.delete(products).where(eq(products.id, productId));
      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.product_deleted',
        entityType: 'product',
        entityId: productId,
        metadata: { slug: existing.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return {
        previousImageUrl: existing.imageUrl.length > 0 ? existing.imageUrl : null,
        catalogVersion: version,
      };
    });

    if (previousImageUrl) {
      this.cleanupOrphanBestEffort(previousImageUrl);
    }
    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'product_deleted',
    });

    return { deleted: true, id: productId };
  }

  private normalizeBundleItems(
    items: readonly { productId: string; requiredQuantity: number; displayOrder?: number }[],
  ): Array<{ productId: string; requiredQuantity: number; displayOrder: number }> {
    const merged = new Map<string, { requiredQuantity: number; displayOrder: number }>();
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      if (!item) continue;
      const existing = merged.get(item.productId);
      if (existing) {
        existing.requiredQuantity += item.requiredQuantity;
      } else {
        merged.set(item.productId, {
          requiredQuantity: item.requiredQuantity,
          displayOrder: item.displayOrder ?? idx,
        });
      }
    }
    return [...merged.entries()].map(([productId, val]) => ({
      productId,
      requiredQuantity: val.requiredQuantity,
      displayOrder: val.displayOrder,
    }));
  }

  async createBundle(
    input: CreateBundleBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<BundleDto> {
    if (input.isSuggestion && input.discountPercent !== 0) {
      throw new ValidationError('Suggestion bundles must have discountPercent equal to 0.');
    }

    const slug = normalizeSlug(input.slug);
    const normalizedItems = this.normalizeBundleItems(input.items);
    const db = this.requireDb();

    try {
      const { bundle, catalogVersion } = await db.transaction(async (tx) => {
        const productIds = normalizedItems.map((i) => i.productId);
        const foundProducts = await tx
          .select({ id: products.id })
          .from(products)
          .where(inArray(products.id, productIds));
        if (foundProducts.length !== productIds.length) {
          throw new NotFoundError(
            'One or more bundle products were not found.',
            'PRODUCT_NOT_FOUND',
          );
        }

        const inserted = await tx
          .insert(bundles)
          .values({
            slug,
            nameKey: input.nameKey.trim(),
            descriptionKey: input.descriptionKey.trim(),
            discountPercent: input.discountPercent,
            isSuggestion: input.isSuggestion,
            isActive: input.isActive,
            displayOrder: input.displayOrder,
          })
          .returning();

        const created = inserted[0];
        if (!created) {
          throw new Error('Failed to create bundle.');
        }

        await tx.insert(bundleItems).values(
          normalizedItems.map((item) => ({
            bundleId: created.id,
            productId: item.productId,
            requiredQuantity: item.requiredQuantity,
            displayOrder: item.displayOrder,
          })),
        );

        if (input.translations) {
          await this.upsertTranslation(
            tx,
            created.nameKey,
            input.translations.nameEn.trim(),
            (input.translations.nameAr ?? input.translations.nameEn).trim(),
          );
          if (input.translations.descriptionEn !== undefined) {
            await this.upsertTranslation(
              tx,
              created.descriptionKey,
              input.translations.descriptionEn.trim(),
              (input.translations.descriptionAr ?? input.translations.descriptionEn).trim(),
            );
          }
        }

        const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
        await tx.insert(auditLogs).values({
          actorUserId,
          action: 'catalog.bundle_created',
          entityType: 'bundle',
          entityId: created.id,
          metadata: { slug: created.slug },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        const dto = await this.loadBundleDto(tx, created.id);
        return { bundle: dto, catalogVersion: version };
      });

      this.eventBus.emit('catalog.version_changed', {
        version: catalogVersion,
        reason: 'bundle_created',
      });
      return bundle;
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new ConflictError(`Bundle slug "${slug}" already exists.`, 'BUNDLE_SLUG_EXISTS');
      }
      throw err;
    }
  }

  async updateBundle(
    bundleId: string,
    input: UpdateBundleBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<BundleDto> {
    if (
      input.nameKey === undefined &&
      input.descriptionKey === undefined &&
      input.discountPercent === undefined &&
      input.isSuggestion === undefined &&
      input.isActive === undefined &&
      input.displayOrder === undefined &&
      input.items === undefined &&
      input.translations === undefined
    ) {
      throw new ValidationError('Provide at least one bundle field to update.');
    }

    const db = this.requireDb();
    const { bundle, catalogVersion } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(bundles)
        .where(eq(bundles.id, bundleId))
        .for('update');
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundError('Bundle not found.', 'BUNDLE_NOT_FOUND');
      }

      const nextIsSuggestion = input.isSuggestion ?? existing.isSuggestion;
      const nextDiscountPercent = input.discountPercent ?? existing.discountPercent;
      if (nextIsSuggestion && nextDiscountPercent !== 0) {
        throw new ValidationError('Suggestion bundles must have discountPercent equal to 0.');
      }

      const nextNameKey = input.nameKey !== undefined ? input.nameKey.trim() : existing.nameKey;
      const nextDescKey =
        input.descriptionKey !== undefined ? input.descriptionKey.trim() : existing.descriptionKey;

      await tx
        .update(bundles)
        .set({
          nameKey: nextNameKey,
          descriptionKey: nextDescKey,
          discountPercent: nextDiscountPercent,
          isSuggestion: nextIsSuggestion,
          isActive: input.isActive ?? existing.isActive,
          displayOrder: input.displayOrder ?? existing.displayOrder,
          updatedAt: new Date(),
        })
        .where(eq(bundles.id, bundleId));

      if (input.items !== undefined) {
        const normalizedItems = this.normalizeBundleItems(input.items);
        const productIds = normalizedItems.map((i) => i.productId);
        const foundProducts = await tx
          .select({ id: products.id })
          .from(products)
          .where(inArray(products.id, productIds));
        if (foundProducts.length !== productIds.length) {
          throw new NotFoundError(
            'One or more bundle products were not found.',
            'PRODUCT_NOT_FOUND',
          );
        }

        await tx.delete(bundleItems).where(eq(bundleItems.bundleId, bundleId));
        await tx.insert(bundleItems).values(
          normalizedItems.map((item) => ({
            bundleId,
            productId: item.productId,
            requiredQuantity: item.requiredQuantity,
            displayOrder: item.displayOrder,
          })),
        );
      }

      if (input.translations) {
        await this.upsertTranslation(
          tx,
          nextNameKey,
          input.translations.nameEn.trim(),
          (input.translations.nameAr ?? input.translations.nameEn).trim(),
        );
        if (input.translations.descriptionEn !== undefined) {
          await this.upsertTranslation(
            tx,
            nextDescKey,
            input.translations.descriptionEn.trim(),
            (input.translations.descriptionAr ?? input.translations.descriptionEn).trim(),
          );
        }
      }

      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.bundle_updated',
        entityType: 'bundle',
        entityId: bundleId,
        metadata: { slug: existing.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      const dto = await this.loadBundleDto(tx, bundleId);
      return { bundle: dto, catalogVersion: version };
    });

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'bundle_updated',
    });
    return bundle;
  }

  async deleteBundle(
    bundleId: string,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<{ deleted: true; id: string }> {
    const db = this.requireDb();
    const { catalogVersion } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(bundles)
        .where(eq(bundles.id, bundleId))
        .for('update');
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundError('Bundle not found.', 'BUNDLE_NOT_FOUND');
      }

      await tx.delete(bundles).where(eq(bundles.id, bundleId));
      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.bundle_deleted',
        entityType: 'bundle',
        entityId: bundleId,
        metadata: { slug: existing.slug },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { catalogVersion: version };
    });

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'bundle_deleted',
    });
    return { deleted: true, id: bundleId };
  }

  async exportConfig(): Promise<ConfigExportDto> {
    const bootstrap = await this.getBootstrap();
    const { payload } = bootstrap;

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      categories: payload.categories.map((c) => ({
        slug: c.slug,
        nameKey: c.nameKey,
        displayOrder: c.displayOrder,
        isArchive: c.isArchive,
      })),
      products: payload.products.map((p) => ({
        slug: p.slug,
        categorySlug: p.categorySlug,
        nameKey: p.nameKey,
        descriptionKey: p.descriptionKey,
        priceMinor: p.priceMinor,
        quantity: p.quantity,
        isUnlimited: p.isUnlimited,
        displayOrder: p.displayOrder,
        imageUrl: p.imageUrl,
        isArchived: p.isArchived,
      })),
      bundles: payload.bundles.map((b) => ({
        slug: b.slug,
        nameKey: b.nameKey,
        descriptionKey: b.descriptionKey,
        discountPercent: b.discountPercent,
        isSuggestion: b.isSuggestion,
        isActive: b.isActive,
        displayOrder: b.displayOrder,
        items: b.items.map((item) => ({
          productSlug: item.productSlug,
          requiredQuantity: item.requiredQuantity,
          displayOrder: item.displayOrder,
        })),
      })),
      translations: Object.entries(payload.translations).map(([key, value]) => ({
        key,
        en: value.en,
        ar: value.ar,
      })),
    };
  }

  async importConfig(
    input: ConfigImportBody,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<ConfigImportResponseDto> {
    const categorySlugs = new Set<string>();
    const normalizedCategories = input.categories.map((c) => {
      const slug = normalizeSlug(c.slug, 'category.slug');
      if (categorySlugs.has(slug)) {
        throw new ValidationError(`Duplicate category slug "${slug}" in config import.`);
      }
      categorySlugs.add(slug);
      return { ...c, slug, nameKey: c.nameKey.trim() };
    });

    const productSlugs = new Set<string>();
    const normalizedProducts = input.products.map((p) => {
      const slug = normalizeSlug(p.slug, 'product.slug');
      if (productSlugs.has(slug)) {
        throw new ValidationError(`Duplicate product slug "${slug}" in config import.`);
      }
      productSlugs.add(slug);

      const categorySlug =
        p.categorySlug !== null ? normalizeSlug(p.categorySlug, 'product.categorySlug') : null;
      if (categorySlug !== null && !categorySlugs.has(categorySlug)) {
        throw new ValidationError(
          `Product "${slug}" references unknown categorySlug "${categorySlug}".`,
        );
      }

      return {
        ...p,
        slug,
        categorySlug,
        nameKey: p.nameKey.trim(),
        descriptionKey: p.descriptionKey.trim(),
        imageUrl: assertSafeImageUrl(p.imageUrl),
      };
    });

    const bundleSlugs = new Set<string>();
    const normalizedBundles = input.bundles.map((b) => {
      const slug = normalizeSlug(b.slug, 'bundle.slug');
      if (bundleSlugs.has(slug)) {
        throw new ValidationError(`Duplicate bundle slug "${slug}" in config import.`);
      }
      bundleSlugs.add(slug);

      if (b.isSuggestion && b.discountPercent !== 0) {
        throw new ValidationError(
          `Suggestion bundle "${slug}" must have discountPercent equal to 0.`,
        );
      }

      const itemSlugs = new Set<string>();
      const items = b.items.map((item) => {
        const productSlug = normalizeSlug(item.productSlug, 'bundle.items.productSlug');
        if (!productSlugs.has(productSlug)) {
          throw new ValidationError(
            `Bundle "${slug}" references unknown productSlug "${productSlug}".`,
          );
        }
        if (itemSlugs.has(productSlug)) {
          throw new ValidationError(
            `Bundle "${slug}" contains duplicate productSlug "${productSlug}".`,
          );
        }
        itemSlugs.add(productSlug);
        return { ...item, productSlug };
      });

      return {
        ...b,
        slug,
        nameKey: b.nameKey.trim(),
        descriptionKey: b.descriptionKey.trim(),
        items,
      };
    });

    const translationKeys = new Set<string>();
    const normalizedTranslations = input.translations.map((t) => {
      const key = t.key.trim();
      if (key.length === 0) {
        throw new ValidationError('Translation key cannot be empty.');
      }
      if (translationKeys.has(key)) {
        throw new ValidationError(`Duplicate translation key "${key}" in config import.`);
      }
      translationKeys.add(key);
      return { key, en: t.en, ar: t.ar };
    });

    const summary = {
      categories: normalizedCategories.length,
      products: normalizedProducts.length,
      bundles: normalizedBundles.length,
      translations: normalizedTranslations.length,
    };

    if (input.dryRun) {
      return {
        dryRun: true,
        applied: false,
        summary,
        catalogVersion: null,
      };
    }

    const db = this.requireDb();
    const { orphanUrls, catalogVersion } = await db.transaction(async (tx) => {
      const now = new Date();
      const existingProducts = await tx.select().from(products);
      const prevImageBySlug = new Map<string, string>();
      for (const ep of existingProducts) {
        if (ep.imageUrl.length > 0) {
          prevImageBySlug.set(ep.slug, ep.imageUrl);
        }
      }

      const categoryIdBySlug = new Map<string, string>();
      for (const cat of normalizedCategories) {
        const upserted = await tx
          .insert(categories)
          .values({
            slug: cat.slug,
            nameKey: cat.nameKey,
            displayOrder: cat.displayOrder,
            isArchive: cat.isArchive,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: categories.slug,
            set: {
              nameKey: cat.nameKey,
              displayOrder: cat.displayOrder,
              isArchive: cat.isArchive,
              updatedAt: now,
            },
          })
          .returning({ id: categories.id, slug: categories.slug });
        const row = upserted[0];
        if (row) {
          categoryIdBySlug.set(row.slug, row.id);
        }
      }

      const productIdBySlug = new Map<string, string>();
      const collectedOrphans: string[] = [];

      for (const prod of normalizedProducts) {
        const prevImg = prevImageBySlug.get(prod.slug);
        if (prevImg && prevImg !== prod.imageUrl) {
          collectedOrphans.push(prevImg);
        }

        const upserted = await tx
          .insert(products)
          .values({
            slug: prod.slug,
            categoryId: prod.categorySlug
              ? (categoryIdBySlug.get(prod.categorySlug) ?? null)
              : null,
            nameKey: prod.nameKey,
            descriptionKey: prod.descriptionKey,
            priceMinor: prod.priceMinor,
            quantity: prod.quantity,
            isUnlimited: prod.isUnlimited,
            displayOrder: prod.displayOrder,
            imageUrl: prod.imageUrl,
            isArchived: prod.isArchived,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: products.slug,
            set: {
              categoryId: prod.categorySlug
                ? (categoryIdBySlug.get(prod.categorySlug) ?? null)
                : null,
              nameKey: prod.nameKey,
              descriptionKey: prod.descriptionKey,
              priceMinor: prod.priceMinor,
              quantity: prod.quantity,
              isUnlimited: prod.isUnlimited,
              displayOrder: prod.displayOrder,
              imageUrl: prod.imageUrl,
              isArchived: prod.isArchived,
              updatedAt: now,
            },
          })
          .returning({ id: products.id, slug: products.slug });
        const row = upserted[0];
        if (row) {
          productIdBySlug.set(row.slug, row.id);
        }
      }

      // Remove bundles, products, and categories omitted from import payload
      if (bundleSlugs.size > 0) {
        await tx.delete(bundles).where(notInArray(bundles.slug, [...bundleSlugs]));
      } else {
        await tx.delete(bundles);
      }

      if (productSlugs.size > 0) {
        const removedProds = await tx
          .delete(products)
          .where(notInArray(products.slug, [...productSlugs]))
          .returning({ imageUrl: products.imageUrl });
        for (const rp of removedProds) {
          if (rp.imageUrl.length > 0) {
            collectedOrphans.push(rp.imageUrl);
          }
        }
      } else {
        const removedProds = await tx.delete(products).returning({ imageUrl: products.imageUrl });
        for (const rp of removedProds) {
          if (rp.imageUrl.length > 0) {
            collectedOrphans.push(rp.imageUrl);
          }
        }
      }

      if (categorySlugs.size > 0) {
        await tx.delete(categories).where(notInArray(categories.slug, [...categorySlugs]));
      }

      for (const b of normalizedBundles) {
        const upserted = await tx
          .insert(bundles)
          .values({
            slug: b.slug,
            nameKey: b.nameKey,
            descriptionKey: b.descriptionKey,
            discountPercent: b.discountPercent,
            isSuggestion: b.isSuggestion,
            isActive: b.isActive,
            displayOrder: b.displayOrder,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: bundles.slug,
            set: {
              nameKey: b.nameKey,
              descriptionKey: b.descriptionKey,
              discountPercent: b.discountPercent,
              isSuggestion: b.isSuggestion,
              isActive: b.isActive,
              displayOrder: b.displayOrder,
              updatedAt: now,
            },
          })
          .returning({ id: bundles.id });

        const bundleRow = upserted[0];
        if (!bundleRow) continue;

        await tx.delete(bundleItems).where(eq(bundleItems.bundleId, bundleRow.id));
        await tx.insert(bundleItems).values(
          b.items.map((item) => ({
            bundleId: bundleRow.id,
            productId: productIdBySlug.get(item.productSlug) ?? '',
            requiredQuantity: item.requiredQuantity,
            displayOrder: item.displayOrder,
          })),
        );
      }

      for (const tr of normalizedTranslations) {
        await this.upsertTranslation(tx, tr.key, tr.en, tr.ar);
      }

      const version = await this.settingsService.bumpCatalogVersion(tx, actorUserId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'catalog.config_imported',
        entityType: 'catalog',
        entityId: 'import',
        metadata: summary,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { orphanUrls: collectedOrphans, catalogVersion: version };
    });

    for (const url of orphanUrls) {
      this.cleanupOrphanBestEffort(url);
    }

    this.eventBus.emit('catalog.version_changed', {
      version: catalogVersion,
      reason: 'config_imported',
    });

    return {
      dryRun: false,
      applied: true,
      summary,
      catalogVersion,
    };
  }
}
