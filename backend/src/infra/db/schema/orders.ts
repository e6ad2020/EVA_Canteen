import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth.js';
import { bundles, products } from './catalog.js';
import { idempotencyStatusEnum, orderStatusEnum, paymentMethodEnum } from './enums.js';

export const orderSequences = pgTable(
  'order_sequences',
  {
    businessDate: text('business_date').primaryKey(),
    lastSeq: integer('last_seq').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_order_sequences_date_format', sql`${table.businessDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
    check('chk_order_sequences_last_seq_non_negative', sql`${table.lastSeq} >= 0`),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    pickupSequence: integer('pickup_sequence').notNull(),
    businessDate: text('business_date').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull().default(0),
    totalAmountMinor: bigint('total_amount_minor', { mode: 'number' }).notNull(),
    status: orderStatusEnum('status').notNull().default('pending'),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    readyNotifiedAt: timestamp('ready_notified_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_orders_created_at').on(table.createdAt),
    index('idx_orders_user_created_desc').on(table.userId, table.createdAt.desc()),
    index('idx_orders_status_created_desc').on(table.status, table.createdAt.desc()),
    index('idx_orders_business_date_seq').on(table.businessDate, table.pickupSequence),
    check('chk_orders_subtotal_non_negative', sql`${table.subtotalMinor} >= 0`),
    check('chk_orders_discount_non_negative', sql`${table.discountMinor} >= 0`),
    check('chk_orders_total_non_negative', sql`${table.totalAmountMinor} >= 0`),
    check(
      'chk_orders_total_consistency',
      sql`${table.totalAmountMinor} = ${table.subtotalMinor} - ${table.discountMinor}`,
    ),
    check('chk_orders_pickup_sequence_positive', sql`${table.pickupSequence} >= 1`),
    check('chk_orders_business_date_format', sql`${table.businessDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    bundleId: uuid('bundle_id').references(() => bundles.id, { onDelete: 'set null' }),
    productSlugSnapshot: text('product_slug_snapshot').notNull(),
    nameKeySnapshot: text('name_key_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    isDiscount: boolean('is_discount').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_order_items_order_id').on(table.orderId),
    index('idx_order_items_product_id').on(table.productId),
    check('chk_order_items_quantity_positive', sql`${table.quantity} >= 1`),
    check(
      'chk_order_items_price_sign',
      sql`((${table.isDiscount} = false AND ${table.unitPriceMinor} >= 0) OR (${table.isDiscount} = true AND ${table.unitPriceMinor} <= 0))`,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scope: text('scope').notNull(),
    actorKey: text('actor_key').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    status: idempotencyStatusEnum('status').notNull().default('in_progress'),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body').$type<unknown>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_idempotency_scope_actor_key').on(
      table.scope,
      table.actorKey,
      table.idempotencyKey,
    ),
    index('idx_idempotency_expires_at').on(table.expiresAt),
  ],
);
