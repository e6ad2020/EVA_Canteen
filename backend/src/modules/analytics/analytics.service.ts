import { and, asc, eq, gte, lt, lte, ne, sql } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import { orderItems, orders, products } from '../../infra/db/schema/index.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import { fromMinorUnits } from '../../shared/money.js';
import {
  formatBusinessDate,
  getCurrentYearMonthInTimeZone,
  getMonthUtcBounds,
} from '../../shared/time.js';
import type {
  AnalyticsQuery,
  AnalyticsResponseDto,
  SalesRankItemDto,
} from './analytics.schemas.js';

const LOW_STOCK_THRESHOLD = 5;

export interface AnalyticsServiceDeps {
  db: DbClient | null;
  canteenTimezone: string;
}

export class AnalyticsService {
  private readonly db: DbClient | null;
  private readonly canteenTimezone: string;

  constructor(deps: AnalyticsServiceDeps) {
    this.db = deps.db;
    this.canteenTimezone = deps.canteenTimezone;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  async getMonthlyAnalytics(query: AnalyticsQuery): Promise<AnalyticsResponseDto> {
    const db = this.requireDb();
    const currentYm = getCurrentYearMonthInTimeZone(this.canteenTimezone);
    const selectedYear = query.year ?? currentYm.year;
    const selectedMonth = query.month ?? currentYm.month;

    const { startUtc, endUtc } = getMonthUtcBounds(
      selectedYear,
      selectedMonth,
      this.canteenTimezone,
    );
    const rangeFilter = and(gte(orders.createdAt, startUtc), lt(orders.createdAt, endUtc));

    const [monthlyOrders, rankedItemsRows, lowStockRows, yearRows] = await Promise.all([
      db
        .select({
          status: orders.status,
          paymentMethod: orders.paymentMethod,
          totalAmountMinor: orders.totalAmountMinor,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(rangeFilter),
      db
        .select({
          productId: orderItems.productId,
          slug: orderItems.productSlugSnapshot,
          nameKey: orderItems.nameKeySnapshot,
          currentImageUrl: products.imageUrl,
          currentQuantity: products.quantity,
          currentIsUnlimited: products.isUnlimited,
          soldCount: sql<string>`COALESCE(SUM(${orderItems.quantity}), 0)::text`,
          grossMinor: sql<string>`COALESCE(SUM(${orderItems.quantity} * ${orderItems.unitPriceMinor}), 0)::text`,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orderItems.orderId, orders.id))
        .leftJoin(products, eq(orderItems.productId, products.id))
        .where(and(rangeFilter, ne(orders.status, 'cancelled'), eq(orderItems.isDiscount, false)))
        .groupBy(
          orderItems.productId,
          orderItems.productSlugSnapshot,
          orderItems.nameKeySnapshot,
          products.imageUrl,
          products.quantity,
          products.isUnlimited,
        ),
      db
        .select()
        .from(products)
        .where(
          and(
            eq(products.isArchived, false),
            eq(products.isUnlimited, false),
            lte(products.quantity, LOW_STOCK_THRESHOLD),
          ),
        )
        .orderBy(asc(products.quantity), asc(products.slug)),
      db.selectDistinct({ yearStr: sql<string>`LEFT(${orders.businessDate}, 4)` }).from(orders),
    ]);

    const ordersByStatus = {
      pending: 0,
      preparing: 0,
      ready: 0,
      delivered: 0,
      cancelled: 0,
    };

    const paymentMethodAccumulator = {
      cash: { count: 0, revenueMinor: 0 },
      card: { count: 0, revenueMinor: 0 },
      wallet: { count: 0, revenueMinor: 0 },
    };

    const dailyOrders: Record<string, number> = {};
    const dailyRevenueMinor: Record<string, number> = {};

    let totalOrders = 0;
    let totalRevenueMinor = 0;

    for (const row of monthlyOrders) {
      ordersByStatus[row.status] += 1;
      if (row.status === 'cancelled') {
        continue;
      }

      totalOrders += 1;
      totalRevenueMinor += row.totalAmountMinor;

      paymentMethodAccumulator[row.paymentMethod].count += 1;
      paymentMethodAccumulator[row.paymentMethod].revenueMinor += row.totalAmountMinor;

      const businessDate = formatBusinessDate(row.createdAt, this.canteenTimezone);
      const dayNumber = String(Number.parseInt(businessDate.slice(8, 10), 10));
      dailyOrders[dayNumber] = (dailyOrders[dayNumber] ?? 0) + 1;
      dailyRevenueMinor[dayNumber] = (dailyRevenueMinor[dayNumber] ?? 0) + row.totalAmountMinor;
    }

    const dailyRevenue: Record<string, number> = {};
    for (const [dayKey, minor] of Object.entries(dailyRevenueMinor)) {
      dailyRevenue[dayKey] = fromMinorUnits(minor);
    }

    const avgOrderValueMinor = totalOrders > 0 ? Math.round(totalRevenueMinor / totalOrders) : 0;

    const itemSalesRanking: SalesRankItemDto[] = rankedItemsRows
      .map((row) => {
        const soldCount = Number(row.soldCount);
        const revenueMinor = Number(row.grossMinor);
        return {
          id: row.productId ?? row.slug,
          slug: row.slug,
          nameKey: row.nameKey,
          imageUrl: row.currentImageUrl ?? '',
          count: soldCount,
          revenueMinor,
          revenue: fromMinorUnits(revenueMinor),
          quantity: row.currentQuantity ?? 0,
          isUnlimited: row.currentIsUnlimited ?? false,
        };
      })
      .sort((a, b) => {
        if (b.count !== a.count) {
          return b.count - a.count;
        }
        return b.revenueMinor - a.revenueMinor;
      });

    const lowStockProducts: SalesRankItemDto[] = lowStockRows.map((p) => ({
      id: p.id,
      slug: p.slug,
      nameKey: p.nameKey,
      imageUrl: p.imageUrl,
      count: 0,
      revenueMinor: 0,
      revenue: 0,
      quantity: p.quantity,
      isUnlimited: p.isUnlimited,
    }));

    const availableYearSet = new Set<number>([currentYm.year, selectedYear]);
    for (const yr of yearRows) {
      const parsedYear = Number.parseInt(yr.yearStr, 10);
      if (Number.isInteger(parsedYear) && parsedYear >= 2020 && parsedYear <= 2100) {
        availableYearSet.add(parsedYear);
      }
    }

    return {
      totalRevenueMinor,
      totalRevenue: fromMinorUnits(totalRevenueMinor),
      totalOrders,
      avgOrderValueMinor,
      avgOrderValue: fromMinorUnits(avgOrderValueMinor),
      itemSalesRanking,
      lowStockProducts,
      dailyOrders,
      dailyRevenueMinor,
      dailyRevenue,
      ordersByStatus,
      revenueByPaymentMethod: {
        cash: {
          count: paymentMethodAccumulator.cash.count,
          revenueMinor: paymentMethodAccumulator.cash.revenueMinor,
          revenue: fromMinorUnits(paymentMethodAccumulator.cash.revenueMinor),
        },
        card: {
          count: paymentMethodAccumulator.card.count,
          revenueMinor: paymentMethodAccumulator.card.revenueMinor,
          revenue: fromMinorUnits(paymentMethodAccumulator.card.revenueMinor),
        },
        wallet: {
          count: paymentMethodAccumulator.wallet.count,
          revenueMinor: paymentMethodAccumulator.wallet.revenueMinor,
          revenue: fromMinorUnits(paymentMethodAccumulator.wallet.revenueMinor),
        },
      },
      selectedMonth,
      selectedYear,
      availableYears: [...availableYearSet].sort((a, b) => b - a),
    };
  }
}
