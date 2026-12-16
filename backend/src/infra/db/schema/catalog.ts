import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth.js';

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    nameKey: text('name_key').notNull(),
    displayOrder: integer('display_order').notNull().default(0),
    isArchive: boolean('is_archive').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_categories_display_order').on(table.displayOrder, table.slug),
    check('chk_categories_display_order_non_negative', sql`${table.displayOrder} >= 0`),
  ],
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    nameKey: text('name_key').notNull(),
    descriptionKey: text('description_key').notNull(),
    priceMinor: bigint('price_minor', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull().default(0),
    isUnlimited: boolean('is_unlimited').notNull().default(false),
    displayOrder: integer('display_order').notNull().default(0),
    imageUrl: text('image_url').notNull().default(''),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_products_category_order').on(table.categoryId, table.displayOrder),
    index('idx_products_active_stock').on(table.isArchived, table.isUnlimited, table.quantity),
    check('chk_products_price_non_negative', sql`${table.priceMinor} >= 0`),
    check('chk_products_quantity_non_negative', sql`${table.quantity} >= 0`),
    check('chk_products_display_order_non_negative', sql`${table.displayOrder} >= 0`),
  ],
);

export const bundles = pgTable(
  'bundles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    nameKey: text('name_key').notNull(),
    descriptionKey: text('description_key').notNull(),
    discountPercent: integer('discount_percent').notNull().default(0),
    isSuggestion: boolean('is_suggestion').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_bundles_active_order').on(table.isActive, table.displayOrder),
    check(
      'chk_bundles_discount_range',
      sql`${table.discountPercent} >= 0 AND ${table.discountPercent} <= 95`,
    ),
    check(
      'chk_bundles_suggestion_zero_discount',
      sql`NOT ${table.isSuggestion} OR ${table.discountPercent} = 0`,
    ),
    check('chk_bundles_display_order_non_negative', sql`${table.displayOrder} >= 0`),
  ],
);

export const bundleItems = pgTable(
  'bundle_items',
  {
    bundleId: uuid('bundle_id')
      .notNull()
      .references(() => bundles.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    requiredQuantity: integer('required_quantity').notNull().default(1),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bundleId, table.productId] }),
    index('idx_bundle_items_product_id').on(table.productId),
    check('chk_bundle_items_required_qty_positive', sql`${table.requiredQuantity} >= 1`),
    check('chk_bundle_items_display_order_non_negative', sql`${table.displayOrder} >= 0`),
  ],
);

export const translations = pgTable('translations', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  en: text('en').notNull().default(''),
  ar: text('ar').notNull().default(''),
  extraLanguages: jsonb('extra_languages').$type<Record<string, string>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const appSettings = pgTable('app_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
