import { and, asc, count, desc, eq, ilike, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import { auditLogs, orders, users, walletTransactions } from '../../infra/db/schema/index.js';
import {
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import type { DomainEventBus } from '../../shared/events/event-bus.js';
import { executeIdempotent } from '../../shared/http/idempotency.js';
import { decodeTimestampCursor, encodeTimestampCursor } from '../../shared/http/pagination.js';
import { fromMinorUnits } from '../../shared/money.js';
import type { RequestContext } from '../auth/auth.types.js';
import type { DbExecutor } from '../settings/settings.service.js';
import type {
  AdjustWalletBody,
  AdjustWalletResponseDto,
  AdminWalletsQuery,
  AdminWalletsResponseDto,
  AdminWalletUserSummaryDto,
  MyWalletTransactionsQuery,
  WalletTransactionDto,
} from './wallet.schemas.js';

export interface WalletServiceDeps {
  db: DbClient | null;
  eventBus: DomainEventBus;
}

export class WalletService {
  private readonly db: DbClient | null;
  private readonly eventBus: DomainEventBus;

  constructor(deps: WalletServiceDeps) {
    this.db = deps.db;
    this.eventBus = deps.eventBus;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  private toTransactionDto(
    row: typeof walletTransactions.$inferSelect,
    userEmail: string | null,
  ): WalletTransactionDto {
    return {
      id: row.id,
      userId: row.userId,
      userEmail,
      orderId: row.orderId,
      actorUserId: row.actorUserId,
      deltaMinor: row.deltaMinor,
      delta: fromMinorUnits(row.deltaMinor),
      balanceAfterMinor: row.balanceAfterMinor,
      balanceAfter: fromMinorUnits(row.balanceAfterMinor),
      reason: row.reason,
      actorType: row.actorType,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async loadUserSummaries(
    executor: DbExecutor,
    userRows: readonly (typeof users.$inferSelect)[],
  ): Promise<AdminWalletUserSummaryDto[]> {
    if (userRows.length === 0) {
      return [];
    }

    const userIds = userRows.map((u) => u.id);
    const aggRows = await executor
      .select({
        userId: orders.userId,
        orderCount: count(orders.id),
        totalSpentMinor: sql<string>`COALESCE(SUM(${orders.totalAmountMinor}), 0)::text`,
      })
      .from(orders)
      .where(and(inArray(orders.userId, userIds), ne(orders.status, 'cancelled')))
      .groupBy(orders.userId);

    const statsByUserId = new Map<string, { orderCount: number; totalSpentMinor: number }>();
    for (const row of aggRows) {
      if (row.userId) {
        statsByUserId.set(row.userId, {
          orderCount: row.orderCount,
          totalSpentMinor: Number(row.totalSpentMinor),
        });
      }
    }

    return userRows.map((u) => {
      const stats = statsByUserId.get(u.id);
      const totalSpentMinor = stats?.totalSpentMinor ?? 0;
      return {
        id: u.id,
        email: u.email,
        role: u.role,
        profilePic: u.profilePic,
        balanceMinor: u.balanceMinor,
        balance: fromMinorUnits(u.balanceMinor),
        orderCount: stats?.orderCount ?? 0,
        totalSpentMinor,
        totalSpent: fromMinorUnits(totalSpentMinor),
        isActive: u.isActive,
        createdAt: u.createdAt.toISOString(),
      };
    });
  }

  async getMyWallet(userId: string): Promise<{
    userId: string;
    email: string;
    balanceMinor: number;
    balance: number;
    updatedAt: string;
  }> {
    const db = this.requireDb();
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const user = rows[0];
    if (!user) {
      throw new NotFoundError('User not found.', 'USER_NOT_FOUND');
    }
    return {
      userId: user.id,
      email: user.email,
      balanceMinor: user.balanceMinor,
      balance: fromMinorUnits(user.balanceMinor),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  async getMyTransactions(
    userId: string,
    query: MyWalletTransactionsQuery,
  ): Promise<{
    data: WalletTransactionDto[];
    meta: { limit: number; nextCursor: string | null; hasMore: boolean };
  }> {
    const db = this.requireDb();
    const userRows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const userEmail = userRows[0]?.email ?? null;

    const conditions: SQL[] = [eq(walletTransactions.userId, userId)];
    if (query.cursor) {
      const decoded = decodeTimestampCursor(query.cursor);
      const cursorDate = new Date(decoded.createdAt);
      const cursorPred = or(
        lt(walletTransactions.createdAt, cursorDate),
        and(eq(walletTransactions.createdAt, cursorDate), lt(walletTransactions.id, decoded.id)),
      );
      if (cursorPred) {
        conditions.push(cursorPred);
      }
    }

    const rows = await db
      .select()
      .from(walletTransactions)
      .where(and(...conditions))
      .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow
        ? encodeTimestampCursor({
            createdAt: lastRow.createdAt.toISOString(),
            id: lastRow.id,
          })
        : null;

    return {
      data: pageRows.map((row) => this.toTransactionDto(row, userEmail)),
      meta: {
        limit: query.limit,
        nextCursor,
        hasMore,
      },
    };
  }

  async getAdminWallets(query: AdminWalletsQuery): Promise<AdminWalletsResponseDto> {
    const db = this.requireDb();
    const trimmedQuery = query.q?.trim() ?? '';
    const filterCond =
      trimmedQuery.length > 0 ? ilike(users.email, `%${trimmedQuery}%`) : undefined;

    const [totalAccountRows, filteredCountRows, userRows, recentTxRows] = await Promise.all([
      db.select({ value: count() }).from(users),
      db.select({ value: count() }).from(users).where(filterCond),
      db
        .select()
        .from(users)
        .where(filterCond)
        .orderBy(desc(users.createdAt), asc(users.email))
        .limit(query.limit)
        .offset(query.offset),
      db
        .select({
          tx: walletTransactions,
          userEmail: users.email,
        })
        .from(walletTransactions)
        .leftJoin(users, eq(walletTransactions.userId, users.id))
        .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
        .limit(query.txLimit),
    ]);

    const totalAccounts = totalAccountRows[0]?.value ?? 0;
    const totalUsers = filteredCountRows[0]?.value ?? 0;
    const summaries = await this.loadUserSummaries(db, userRows);

    return {
      users: summaries,
      recentTransactions: recentTxRows.map((entry) =>
        this.toTransactionDto(entry.tx, entry.userEmail ?? null),
      ),
      totalUsers,
      totalAccounts,
      limit: query.limit,
      offset: query.offset,
      hasMore: query.offset + summaries.length < totalUsers,
      query: trimmedQuery,
    };
  }

  async adjustWallet(
    targetUserId: string,
    input: AdjustWalletBody,
    actorUserId: string,
    idempotencyKey: string,
    ctx: RequestContext,
  ): Promise<{ statusCode: number; body: AdjustWalletResponseDto; replayed: boolean }> {
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length === 0) {
      throw new ValidationError('Adjustment reason cannot be empty.');
    }

    if ((input.mode === 'credit' || input.mode === 'deduct') && input.amountMinor <= 0) {
      throw new ValidationError(
        'amountMinor must be at least 1 for credit and deduct adjustments.',
      );
    }

    const db = this.requireDb();
    return executeIdempotent<AdjustWalletResponseDto>(
      db,
      {
        scope: 'wallets:adjust',
        actorKey: `admin:${actorUserId}:${targetUserId}`,
        idempotencyKey,
        requestPayload: {
          targetUserId,
          mode: input.mode,
          amountMinor: input.amountMinor,
          reason: trimmedReason,
        },
      },
      async (tx) => {
        const targetRows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetUserId))
          .for('update');
        const target = targetRows[0];
        if (!target) {
          throw new NotFoundError('Target user not found.', 'USER_NOT_FOUND');
        }

        let deltaMinor: number;
        let nextBalanceMinor: number;

        if (input.mode === 'credit') {
          deltaMinor = input.amountMinor;
          nextBalanceMinor = target.balanceMinor + input.amountMinor;
        } else if (input.mode === 'deduct') {
          if (target.balanceMinor < input.amountMinor) {
            throw new ValidationError(
              'Insufficient wallet balance for deduction.',
              {
                balanceMinor: target.balanceMinor,
                deductMinor: input.amountMinor,
                balance: fromMinorUnits(target.balanceMinor),
                deduct: fromMinorUnits(input.amountMinor),
              },
              'INSUFFICIENT_BALANCE',
            );
          }
          deltaMinor = -input.amountMinor;
          nextBalanceMinor = target.balanceMinor - input.amountMinor;
        } else {
          nextBalanceMinor = input.amountMinor;
          deltaMinor = nextBalanceMinor - target.balanceMinor;
        }

        const now = new Date();
        const updatedUserRows = await tx
          .update(users)
          .set({ balanceMinor: nextBalanceMinor, updatedAt: now })
          .where(eq(users.id, target.id))
          .returning();
        const updatedUser = updatedUserRows[0];
        if (!updatedUser) {
          throw new Error('Failed to update wallet balance.');
        }

        const insertedTxRows = await tx
          .insert(walletTransactions)
          .values({
            userId: target.id,
            orderId: null,
            actorUserId,
            deltaMinor,
            balanceAfterMinor: nextBalanceMinor,
            reason: trimmedReason,
            actorType: 'admin',
            createdAt: now,
          })
          .returning();
        const createdTx = insertedTxRows[0];
        if (!createdTx) {
          throw new Error('Failed to insert wallet transaction.');
        }

        await tx.insert(auditLogs).values({
          actorUserId,
          action: 'wallet.admin_adjusted',
          entityType: 'user_wallet',
          entityId: target.id,
          metadata: {
            mode: input.mode,
            amountMinor: input.amountMinor,
            deltaMinor,
            previousBalanceMinor: target.balanceMinor,
            balanceAfterMinor: nextBalanceMinor,
            reason: trimmedReason,
          },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        const [summary] = await this.loadUserSummaries(tx, [updatedUser]);
        if (!summary) {
          throw new Error('Failed to build user wallet summary.');
        }

        const txDto = this.toTransactionDto(createdTx, updatedUser.email);

        return {
          statusCode: 200,
          body: {
            user: summary,
            transaction: txDto,
          },
          afterCommit: () => {
            this.eventBus.emit('wallet.balance_changed', {
              userId: updatedUser.id,
              balanceMinor: nextBalanceMinor,
              deltaMinor,
              reason: trimmedReason,
              actorType: 'admin',
            });
          },
        };
      },
    );
  }
}
