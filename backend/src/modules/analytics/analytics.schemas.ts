import { z } from 'zod';

export const analyticsQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

export const salesRankItemSchema = z.object({
  id: z.string(),
  slug: z.string(),
  nameKey: z.string(),
  imageUrl: z.string(),
  count: z.number().int().nonnegative(),
  revenueMinor: z.number().int().nonnegative(),
  revenue: z.number().nonnegative(),
  quantity: z.number().int().nonnegative(),
  isUnlimited: z.boolean(),
});

export const paymentMethodBreakdownEntrySchema = z.object({
  count: z.number().int().nonnegative(),
  revenueMinor: z.number().int().nonnegative(),
  revenue: z.number().nonnegative(),
});

export const analyticsResponseSchema = z.object({
  totalRevenueMinor: z.number().int().nonnegative(),
  totalRevenue: z.number().nonnegative(),
  totalOrders: z.number().int().nonnegative(),
  avgOrderValueMinor: z.number().int().nonnegative(),
  avgOrderValue: z.number().nonnegative(),
  itemSalesRanking: z.array(salesRankItemSchema),
  lowStockProducts: z.array(salesRankItemSchema),
  dailyOrders: z.record(z.string(), z.number().int().nonnegative()),
  dailyRevenueMinor: z.record(z.string(), z.number().int().nonnegative()),
  dailyRevenue: z.record(z.string(), z.number().nonnegative()),
  ordersByStatus: z.object({
    pending: z.number().int().nonnegative(),
    preparing: z.number().int().nonnegative(),
    ready: z.number().int().nonnegative(),
    delivered: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }),
  revenueByPaymentMethod: z.object({
    cash: paymentMethodBreakdownEntrySchema,
    card: paymentMethodBreakdownEntrySchema,
    wallet: paymentMethodBreakdownEntrySchema,
  }),
  selectedMonth: z.number().int().min(1).max(12),
  selectedYear: z.number().int().min(2020).max(2100),
  availableYears: z.array(z.number().int()),
});

export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
export type AnalyticsResponseDto = z.infer<typeof analyticsResponseSchema>;
export type SalesRankItemDto = z.infer<typeof salesRankItemSchema>;
