import { z } from 'zod';

import { settingsDtoSchema } from '../settings/settings.schemas.js';

export const categoryDtoSchema = z.object({
  id: z.string(),
  slug: z.string(),
  nameKey: z.string(),
  displayOrder: z.number().int().nonnegative(),
  isArchive: z.boolean(),
  productIds: z.array(z.string()),
});

export const productDtoSchema = z.object({
  id: z.string(),
  slug: z.string(),
  categoryId: z.string().nullable(),
  categorySlug: z.string().nullable(),
  nameKey: z.string(),
  descriptionKey: z.string(),
  priceMinor: z.number().int().nonnegative(),
  price: z.number().nonnegative(),
  quantity: z.number().int().nonnegative(),
  isUnlimited: z.boolean(),
  displayOrder: z.number().int().nonnegative(),
  imageUrl: z.string(),
  isArchived: z.boolean(),
});

export const bundleItemDtoSchema = z.object({
  productId: z.string(),
  productSlug: z.string(),
  requiredQuantity: z.number().int().min(1),
  displayOrder: z.number().int().nonnegative(),
});

export const bundleDtoSchema = z.object({
  id: z.string(),
  slug: z.string(),
  nameKey: z.string(),
  descriptionKey: z.string(),
  discountPercent: z.number().int().min(0).max(95),
  isSuggestion: z.boolean(),
  isActive: z.boolean(),
  displayOrder: z.number().int().nonnegative(),
  itemIds: z.array(z.string()),
  items: z.array(bundleItemDtoSchema),
});

export const translationEntrySchema = z.object({
  en: z.string(),
  ar: z.string(),
});

export const bootstrapResponseSchema = z.object({
  categories: z.array(categoryDtoSchema),
  products: z.array(productDtoSchema),
  bundles: z.array(bundleDtoSchema),
  translations: z.record(z.string(), translationEntrySchema),
  settings: settingsDtoSchema,
});

const categoryTranslationsInputSchema = z.object({
  en: z.string().min(1).max(200),
  ar: z.string().min(1).max(200).optional(),
});

export const createCategoryBodySchema = z.object({
  slug: z.string().min(1).max(64),
  nameKey: z.string().min(1).max(128),
  displayOrder: z.number().int().min(0).default(0),
  isArchive: z.boolean().default(false),
  translations: categoryTranslationsInputSchema.optional(),
});

export const updateCategoryBodySchema = z.object({
  nameKey: z.string().min(1).max(128).optional(),
  displayOrder: z.number().int().min(0).optional(),
  isArchive: z.boolean().optional(),
  translations: categoryTranslationsInputSchema.optional(),
});

export const reorderCategoriesBodySchema = z.object({
  categoryIds: z.array(z.uuid()).min(1).max(200),
});

export const categoryMutationResponseSchema = z.object({
  category: categoryDtoSchema,
});

export const reorderCategoriesResponseSchema = z.object({
  categories: z.array(categoryDtoSchema),
});

const productTranslationsInputSchema = z.object({
  nameEn: z.string().min(1).max(200),
  nameAr: z.string().min(1).max(200).optional(),
  descriptionEn: z.string().max(1000).optional(),
  descriptionAr: z.string().max(1000).optional(),
});

export const createProductBodySchema = z.object({
  slug: z.string().min(1).max(64),
  categoryId: z.uuid().nullable().optional(),
  nameKey: z.string().min(1).max(128),
  descriptionKey: z.string().min(1).max(128),
  priceMinor: z.number().int().min(0).max(10_000_000),
  quantity: z.number().int().min(0).max(100_000).default(0),
  isUnlimited: z.boolean().default(false),
  displayOrder: z.number().int().min(0).default(0),
  imageUrl: z.string().max(1024).default(''),
  isArchived: z.boolean().default(false),
  translations: productTranslationsInputSchema.optional(),
});

export const updateProductBodySchema = z.object({
  categoryId: z.uuid().nullable().optional(),
  nameKey: z.string().min(1).max(128).optional(),
  descriptionKey: z.string().min(1).max(128).optional(),
  priceMinor: z.number().int().min(0).max(10_000_000).optional(),
  quantity: z.number().int().min(0).max(100_000).optional(),
  isUnlimited: z.boolean().optional(),
  displayOrder: z.number().int().min(0).optional(),
  imageUrl: z.string().max(1024).optional(),
  isArchived: z.boolean().optional(),
  translations: productTranslationsInputSchema.optional(),
});

export const productMutationResponseSchema = z.object({
  product: productDtoSchema,
});

const bundleTranslationsInputSchema = z.object({
  nameEn: z.string().min(1).max(200),
  nameAr: z.string().min(1).max(200).optional(),
  descriptionEn: z.string().max(1000).optional(),
  descriptionAr: z.string().max(1000).optional(),
});

export const bundleItemInputSchema = z.object({
  productId: z.uuid(),
  requiredQuantity: z.number().int().min(1).max(50).default(1),
  displayOrder: z.number().int().min(0).optional(),
});

export const createBundleBodySchema = z.object({
  slug: z.string().min(1).max(64),
  nameKey: z.string().min(1).max(128),
  descriptionKey: z.string().min(1).max(128),
  discountPercent: z.number().int().min(0).max(95).default(0),
  isSuggestion: z.boolean().default(false),
  isActive: z.boolean().default(true),
  displayOrder: z.number().int().min(0).default(0),
  items: z.array(bundleItemInputSchema).min(1).max(30),
  translations: bundleTranslationsInputSchema.optional(),
});

export const updateBundleBodySchema = z.object({
  nameKey: z.string().min(1).max(128).optional(),
  descriptionKey: z.string().min(1).max(128).optional(),
  discountPercent: z.number().int().min(0).max(95).optional(),
  isSuggestion: z.boolean().optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.number().int().min(0).optional(),
  items: z.array(bundleItemInputSchema).min(1).max(30).optional(),
  translations: bundleTranslationsInputSchema.optional(),
});

export const bundleMutationResponseSchema = z.object({
  bundle: bundleDtoSchema,
});

export const deleteCatalogResourceResponseSchema = z.object({
  deleted: z.literal(true),
  id: z.string(),
});

export const uuidParamsSchema = z.object({
  id: z.uuid(),
});

export const configExportTranslationSchema = z.object({
  key: z.string().min(1).max(128),
  en: z.string().max(1000),
  ar: z.string().max(1000),
});

export const configExportBundleItemSchema = z.object({
  productSlug: z.string().min(1).max(64),
  requiredQuantity: z.number().int().min(1).max(50).default(1),
  displayOrder: z.number().int().min(0).default(0),
});

export const configExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  categories: z.array(
    z.object({
      slug: z.string().min(1).max(64),
      nameKey: z.string().min(1).max(128),
      displayOrder: z.number().int().min(0),
      isArchive: z.boolean(),
    }),
  ),
  products: z.array(
    z.object({
      slug: z.string().min(1).max(64),
      categorySlug: z.string().nullable(),
      nameKey: z.string().min(1).max(128),
      descriptionKey: z.string().min(1).max(128),
      priceMinor: z.number().int().min(0).max(10_000_000),
      quantity: z.number().int().min(0).max(100_000),
      isUnlimited: z.boolean(),
      displayOrder: z.number().int().min(0),
      imageUrl: z.string().max(1024),
      isArchived: z.boolean(),
    }),
  ),
  bundles: z.array(
    z.object({
      slug: z.string().min(1).max(64),
      nameKey: z.string().min(1).max(128),
      descriptionKey: z.string().min(1).max(128),
      discountPercent: z.number().int().min(0).max(95),
      isSuggestion: z.boolean(),
      isActive: z.boolean(),
      displayOrder: z.number().int().min(0),
      items: z.array(configExportBundleItemSchema).min(1).max(30),
    }),
  ),
  translations: z.array(configExportTranslationSchema),
});

export const configImportBodySchema = z.object({
  dryRun: z.boolean().default(false),
  categories: configExportSchema.shape.categories.min(1),
  products: configExportSchema.shape.products,
  bundles: configExportSchema.shape.bundles.default([]),
  translations: configExportSchema.shape.translations.default([]),
});

export const configImportResponseSchema = z.object({
  dryRun: z.boolean(),
  applied: z.boolean(),
  summary: z.object({
    categories: z.number().int().nonnegative(),
    products: z.number().int().nonnegative(),
    bundles: z.number().int().nonnegative(),
    translations: z.number().int().nonnegative(),
  }),
  catalogVersion: z.number().int().positive().nullable(),
});

export type CategoryDto = z.infer<typeof categoryDtoSchema>;
export type ProductDto = z.infer<typeof productDtoSchema>;
export type BundleDto = z.infer<typeof bundleDtoSchema>;
export type BootstrapResponseDto = z.infer<typeof bootstrapResponseSchema>;
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;
export type ReorderCategoriesBody = z.infer<typeof reorderCategoriesBodySchema>;
export type CreateProductBody = z.infer<typeof createProductBodySchema>;
export type UpdateProductBody = z.infer<typeof updateProductBodySchema>;
export type CreateBundleBody = z.infer<typeof createBundleBodySchema>;
export type UpdateBundleBody = z.infer<typeof updateBundleBodySchema>;
export type ConfigExportDto = z.infer<typeof configExportSchema>;
export type ConfigImportBody = z.infer<typeof configImportBodySchema>;
export type ConfigImportResponseDto = z.infer<typeof configImportResponseSchema>;
