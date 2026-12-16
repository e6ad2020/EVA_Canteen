import { z } from 'zod';

import { paginationMetaSchema } from '../../shared/http/pagination.js';
import { ORDER_STATUSES } from './order-state-machine.js';

export const paymentMethodSchema = z.enum(['cash', 'card', 'wallet']);
export const orderStatusSchema = z.enum(ORDER_STATUSES);

export const orderItemInputSchema = z.object({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(100),
});

export const quoteBodySchema = z.object({
  items: z.array(orderItemInputSchema).min(1).max(100),
});

export const createOrderBodySchema = z.object({
  items: z.array(orderItemInputSchema).min(1).max(100),
  paymentMethod: paymentMethodSchema,
});

export const pricedRegularItemSchema = z.object({
  productId: z.string(),
  slug: z.string(),
  nameKey: z.string(),
  quantity: z.number().int().min(1),
  unitPriceMinor: z.number().int().nonnegative(),
  unitPrice: z.number().nonnegative(),
  lineTotalMinor: z.number().int().nonnegative(),
  lineTotal: z.number().nonnegative(),
});

export const pricedBundleDiscountSchema = z.object({
  bundleId: z.string(),
  slug: z.string(),
  nameKey: z.string(),
  discountPercent: z.number().int().min(1).max(95),
  qualifyingSets: z.number().int().min(1),
  singleSetDiscountMinor: z.number().int().nonnegative(),
  totalDiscountMinor: z.number().int().nonnegative(),
  totalDiscount: z.number().nonnegative(),
});

export const orderPricingSchema = z.object({
  regularItems: z.array(pricedRegularItemSchema),
  appliedBundles: z.array(pricedBundleDiscountSchema),
  subtotalMinor: z.number().int().nonnegative(),
  subtotal: z.number().nonnegative(),
  discountMinor: z.number().int().nonnegative(),
  discount: z.number().nonnegative(),
  totalAmountMinor: z.number().int().nonnegative(),
  totalAmount: z.number().nonnegative(),
});

export const quoteResponseSchema = z.object({
  quote: orderPricingSchema,
});

export const orderItemDtoSchema = z.object({
  id: z.string(),
  productId: z.string().nullable(),
  bundleId: z.string().nullable(),
  productSlug: z.string(),
  nameKey: z.string(),
  quantity: z.number().int().min(1),
  unitPriceMinor: z.number().int(),
  unitPrice: z.number(),
  isDiscount: z.boolean(),
});

export const orderDtoSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  pickupSequence: z.number().int().min(1),
  businessDate: z.string(),
  userId: z.string().nullable(),
  userEmail: z.string().nullable(),
  userProfilePic: z.string().nullable(),
  subtotalMinor: z.number().int().nonnegative(),
  subtotal: z.number().nonnegative(),
  discountMinor: z.number().int().nonnegative(),
  discount: z.number().nonnegative(),
  totalAmountMinor: z.number().int().nonnegative(),
  totalAmount: z.number().nonnegative(),
  status: orderStatusSchema,
  paymentMethod: paymentMethodSchema,
  readyNotifiedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelledBy: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  items: z.array(orderItemDtoSchema),
});

export const createOrderResponseSchema = z.object({
  order: orderDtoSchema,
  pricing: orderPricingSchema,
  walletBalanceMinor: z.number().int().nonnegative().nullable(),
  walletBalance: z.number().nonnegative().nullable(),
});

export const singleOrderResponseSchema = z.object({
  order: orderDtoSchema,
});

export const myOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
  status: orderStatusSchema.optional(),
});

export const adminOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).optional(),
  status: orderStatusSchema.optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must use YYYY-MM-DD format.')
    .optional(),
  q: z.string().max(120).optional(),
});

export const paginatedOrdersResponseSchema = z.object({
  data: z.array(orderDtoSchema),
  meta: paginationMetaSchema,
});

export const orderIdParamsSchema = z.object({
  id: z.uuid(),
});

export const cancelOrderBodySchema = z.object({
  reason: z.string().max(500).optional(),
});

export const updateOrderStatusBodySchema = z.object({
  status: orderStatusSchema,
  cancelReason: z.string().max(500).optional(),
});

export type QuoteBody = z.infer<typeof quoteBodySchema>;
export type CreateOrderBody = z.infer<typeof createOrderBodySchema>;
export type OrderItemDto = z.infer<typeof orderItemDtoSchema>;
export type OrderDto = z.infer<typeof orderDtoSchema>;
export type CreateOrderResponseDto = z.infer<typeof createOrderResponseSchema>;
export type MyOrdersQuery = z.infer<typeof myOrdersQuerySchema>;
export type AdminOrdersQuery = z.infer<typeof adminOrdersQuerySchema>;
export type CancelOrderBody = z.infer<typeof cancelOrderBodySchema>;
export type UpdateOrderStatusBody = z.infer<typeof updateOrderStatusBodySchema>;
