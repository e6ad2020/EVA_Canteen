import { z } from 'zod';

import { paginationMetaSchema } from '../../shared/http/pagination.js';

export const walletBalanceSchema = z.object({
  userId: z.string(),
  email: z.string(),
  balanceMinor: z.number().int().nonnegative(),
  balance: z.number().nonnegative(),
  updatedAt: z.string(),
});

export const myWalletResponseSchema = z.object({
  wallet: walletBalanceSchema,
});

export const walletTransactionDtoSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userEmail: z.string().nullable(),
  orderId: z.string().nullable(),
  actorUserId: z.string().nullable(),
  deltaMinor: z.number().int(),
  delta: z.number(),
  balanceAfterMinor: z.number().int().nonnegative(),
  balanceAfter: z.number().nonnegative(),
  reason: z.string(),
  actorType: z.string(),
  createdAt: z.string(),
});

export const myWalletTransactionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
});

export const paginatedWalletTransactionsResponseSchema = z.object({
  data: z.array(walletTransactionDtoSchema),
  meta: paginationMetaSchema,
});

export const adminWalletsQuerySchema = z.object({
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  txLimit: z.coerce.number().int().min(1).max(50).default(20),
});

export const adminWalletUserSummarySchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(['student', 'staff', 'admin']),
  profilePic: z.string(),
  balanceMinor: z.number().int().nonnegative(),
  balance: z.number().nonnegative(),
  orderCount: z.number().int().nonnegative(),
  totalSpentMinor: z.number().int().nonnegative(),
  totalSpent: z.number().nonnegative(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const adminWalletsResponseSchema = z.object({
  users: z.array(adminWalletUserSummarySchema),
  recentTransactions: z.array(walletTransactionDtoSchema),
  totalUsers: z.number().int().nonnegative(),
  totalAccounts: z.number().int().nonnegative(),
  limit: z.number().int().min(1),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  query: z.string(),
});

export const walletUserIdParamsSchema = z.object({
  userId: z.uuid(),
});

export const adjustWalletBodySchema = z.object({
  mode: z.enum(['credit', 'deduct', 'set']),
  amountMinor: z.number().int().min(0).max(10_000_000),
  reason: z.string().min(1).max(200),
});

export const adjustWalletResponseSchema = z.object({
  user: adminWalletUserSummarySchema,
  transaction: walletTransactionDtoSchema,
});

export type MyWalletTransactionsQuery = z.infer<typeof myWalletTransactionsQuerySchema>;
export type AdminWalletsQuery = z.infer<typeof adminWalletsQuerySchema>;
export type AdjustWalletBody = z.infer<typeof adjustWalletBodySchema>;
export type WalletTransactionDto = z.infer<typeof walletTransactionDtoSchema>;
export type AdminWalletUserSummaryDto = z.infer<typeof adminWalletUserSummarySchema>;
export type AdjustWalletResponseDto = z.infer<typeof adjustWalletResponseSchema>;
export type AdminWalletsResponseDto = z.infer<typeof adminWalletsResponseSchema>;
