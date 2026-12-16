import { and, asc, desc, eq, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import {
  auditLogs,
  bundleItems,
  bundles,
  orderItems,
  orders,
  orderSequences,
  products,
  users,
  walletTransactions,
} from '../../infra/db/schema/index.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import type { DomainEventBus, OrderReadyEvent } from '../../shared/events/event-bus.js';
import type { AuthenticatedUser } from '../../shared/http/fastify.d.js';
import { executeIdempotent, type DbTransaction } from '../../shared/http/idempotency.js';
import { decodeTimestampCursor, encodeTimestampCursor } from '../../shared/http/pagination.js';
import { fromMinorUnits } from '../../shared/money.js';
import { formatBusinessDate, formatOrderNumber } from '../../shared/time.js';
import type { UserRole } from '../auth/auth.types.js';
import type { RequestContext } from '../auth/auth.types.js';
import type { DbExecutor, SettingsService } from '../settings/settings.service.js';
import {
  assertCanCancelOrder,
  assertValidStatusTransition,
  shouldTriggerReadyNotification,
  type OrderStatus,
} from './order-state-machine.js';
import type {
  AdminOrdersQuery,
  CreateOrderBody,
  CreateOrderResponseDto,
  MyOrdersQuery,
  OrderDto,
  OrderItemDto,
  QuoteBody,
} from './orders.schemas.js';
import {
  calculateOrderPricing,
  type OrderPricingResult,
  type PricingBundleInput,
  type PricingProductInput,
} from './pricing-engine.js';

export interface OrdersServiceDeps {
  db: DbClient | null;
  settingsService: SettingsService;
  eventBus: DomainEventBus;
  canteenTimezone: string;
}

export class OrdersService {
  private readonly db: DbClient | null;
  private readonly settingsService: SettingsService;
  private readonly eventBus: DomainEventBus;
  private readonly canteenTimezone: string;

  constructor(deps: OrdersServiceDeps) {
    this.db = deps.db;
    this.settingsService = deps.settingsService;
    this.eventBus = deps.eventBus;
    this.canteenTimezone = deps.canteenTimezone;
  }

  private requireDb(): DbClient {
    if (!this.db) {
      throw new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED');
    }
    return this.db;
  }

  private async loadActiveDiscountBundles(executor: DbExecutor): Promise<PricingBundleInput[]> {
    const activeBundles = await executor
      .select()
      .from(bundles)
      .where(and(eq(bundles.isActive, true), eq(bundles.isSuggestion, false)));

    if (activeBundles.length === 0) {
      return [];
    }

    const bundleIds = activeBundles.map((b) => b.id);
    const items = await executor
      .select()
      .from(bundleItems)
      .where(inArray(bundleItems.bundleId, bundleIds));

    const itemsByBundleId = new Map<string, { productId: string; requiredQuantity: number }[]>();
    for (const item of items) {
      const list = itemsByBundleId.get(item.bundleId) ?? [];
      list.push({ productId: item.productId, requiredQuantity: item.requiredQuantity });
      itemsByBundleId.set(item.bundleId, list);
    }

    return activeBundles.map((b) => ({
      id: b.id,
      slug: b.slug,
      nameKey: b.nameKey,
      discountPercent: b.discountPercent,
      isSuggestion: b.isSuggestion,
      isActive: b.isActive,
      displayOrder: b.displayOrder,
      items: itemsByBundleId.get(b.id) ?? [],
    }));
  }

  private async hydrateOrderDtos(
    executor: DbExecutor,
    orderRows: readonly (typeof orders.$inferSelect)[],
  ): Promise<OrderDto[]> {
    if (orderRows.length === 0) {
      return [];
    }

    const orderIds = orderRows.map((o) => o.id);
    const userIds = [
      ...new Set(orderRows.map((o) => o.userId).filter((id): id is string => id !== null)),
    ];

    const [itemRows, userRows] = await Promise.all([
      executor
        .select()
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds))
        .orderBy(asc(orderItems.isDiscount), asc(orderItems.createdAt), asc(orderItems.id)),
      userIds.length > 0
        ? executor
            .select({ id: users.id, email: users.email, profilePic: users.profilePic })
            .from(users)
            .where(inArray(users.id, userIds))
        : Promise.resolve([]),
    ]);

    const userById = new Map<string, { email: string; profilePic: string }>();
    for (const u of userRows) {
      userById.set(u.id, { email: u.email, profilePic: u.profilePic });
    }

    const itemsByOrderId = new Map<string, OrderItemDto[]>();
    for (const row of itemRows) {
      const list = itemsByOrderId.get(row.orderId) ?? [];
      list.push({
        id: row.id,
        productId: row.productId,
        bundleId: row.bundleId,
        productSlug: row.productSlugSnapshot,
        nameKey: row.nameKeySnapshot,
        quantity: row.quantity,
        unitPriceMinor: row.unitPriceMinor,
        unitPrice: fromMinorUnits(row.unitPriceMinor),
        isDiscount: row.isDiscount,
      });
      itemsByOrderId.set(row.orderId, list);
    }

    return orderRows.map((row) => {
      const owner = row.userId ? userById.get(row.userId) : undefined;
      return {
        id: row.id,
        orderNumber: row.orderNumber,
        pickupSequence: row.pickupSequence,
        businessDate: row.businessDate,
        userId: row.userId,
        userEmail: owner?.email ?? null,
        userProfilePic: owner?.profilePic ?? null,
        subtotalMinor: row.subtotalMinor,
        subtotal: fromMinorUnits(row.subtotalMinor),
        discountMinor: row.discountMinor,
        discount: fromMinorUnits(row.discountMinor),
        totalAmountMinor: row.totalAmountMinor,
        totalAmount: fromMinorUnits(row.totalAmountMinor),
        status: row.status,
        paymentMethod: row.paymentMethod,
        readyNotifiedAt: row.readyNotifiedAt ? row.readyNotifiedAt.toISOString() : null,
        cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
        cancelledBy: row.cancelledBy,
        cancelReason: row.cancelReason,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        items: itemsByOrderId.get(row.id) ?? [],
      };
    });
  }

  async quote(input: QuoteBody): Promise<OrderPricingResult> {
    const db = this.requireDb();
    const sortedIds = [...new Set(input.items.map((i) => i.productId))].sort();

    const [productRows, activeBundles] = await Promise.all([
      db.select().from(products).where(inArray(products.id, sortedIds)),
      this.loadActiveDiscountBundles(db),
    ]);

    const pricingProducts: PricingProductInput[] = productRows.map((p) => ({
      id: p.id,
      slug: p.slug,
      nameKey: p.nameKey,
      priceMinor: p.priceMinor,
      quantity: p.quantity,
      isUnlimited: p.isUnlimited,
      isArchived: p.isArchived,
    }));

    return calculateOrderPricing({
      cartItems: input.items,
      products: pricingProducts,
      bundles: activeBundles,
      enforceStock: false,
    });
  }

  async createOrder(
    input: CreateOrderBody,
    authUser: AuthenticatedUser | undefined,
    idempotencyKey: string,
    ctx: RequestContext,
  ): Promise<{ statusCode: number; body: CreateOrderResponseDto; replayed: boolean }> {
    if (input.paymentMethod === 'wallet' && !authUser) {
      throw new UnauthorizedError(
        'Authentication is required when paying by wallet.',
        'WALLET_AUTH_REQUIRED',
      );
    }

    const db = this.requireDb();
    const actorKey = authUser ? `user:${authUser.id}` : `guest:${ctx.ipAddress ?? 'unknown'}`;

    return executeIdempotent<CreateOrderResponseDto>(
      db,
      {
        scope: 'orders:create',
        actorKey,
        idempotencyKey,
        requestPayload: {
          items: input.items,
          paymentMethod: input.paymentMethod,
          userId: authUser?.id ?? null,
        },
      },
      async (tx) => {
        const settings = await this.settingsService.getSettings(tx);
        if (!settings.canteenOpen) {
          throw new ConflictError('The canteen is currently closed.', 'CANTEEN_CLOSED');
        }
        if (!settings.paymentMethods[input.paymentMethod]) {
          throw new ConflictError(
            `Payment method "${input.paymentMethod}" is currently disabled.`,
            'PAYMENT_METHOD_DISABLED',
          );
        }

        const sortedProductIds = [...new Set(input.items.map((i) => i.productId))].sort();
        const lockedProducts = await tx
          .select()
          .from(products)
          .where(inArray(products.id, sortedProductIds))
          .orderBy(asc(products.id))
          .for('update');

        const activeBundles = await this.loadActiveDiscountBundles(tx);

        const pricingProducts: PricingProductInput[] = lockedProducts.map((p) => ({
          id: p.id,
          slug: p.slug,
          nameKey: p.nameKey,
          priceMinor: p.priceMinor,
          quantity: p.quantity,
          isUnlimited: p.isUnlimited,
          isArchived: p.isArchived,
        }));

        const pricing = calculateOrderPricing({
          cartItems: input.items,
          products: pricingProducts,
          bundles: activeBundles,
          enforceStock: true,
        });

        let walletBalanceMinor: number | null = null;
        let walletDeltaEvent:
          { userId: string; balanceMinor: number; deltaMinor: number; reason: string } | undefined;
        let lockedUser: typeof users.$inferSelect | undefined;

        if (input.paymentMethod === 'wallet' && authUser) {
          const userRows = await tx
            .select()
            .from(users)
            .where(eq(users.id, authUser.id))
            .for('update');
          lockedUser = userRows[0];
          if (!lockedUser || !lockedUser.isActive) {
            throw new UnauthorizedError(
              'Account is disabled or no longer exists.',
              'ACCOUNT_DISABLED',
            );
          }

          if (lockedUser.balanceMinor < pricing.totalAmountMinor) {
            throw new ValidationError(
              'Insufficient wallet balance to complete this order.',
              {
                balanceMinor: lockedUser.balanceMinor,
                requiredMinor: pricing.totalAmountMinor,
                balance: fromMinorUnits(lockedUser.balanceMinor),
                required: pricing.totalAmount,
              },
              'INSUFFICIENT_BALANCE',
            );
          }
        }

        const productMap = new Map(lockedProducts.map((p) => [p.id, p]));
        const now = new Date();
        const stockEvents: Array<{
          productId: string;
          slug: string;
          quantity: number;
          isUnlimited: boolean;
        }> = [];

        const regularItemsByProductId = [...pricing.regularItems].sort((a, b) =>
          a.productId.localeCompare(b.productId),
        );

        for (const item of regularItemsByProductId) {
          const prod = productMap.get(item.productId);
          if (!prod || prod.isUnlimited) {
            continue;
          }
          const updatedQty = prod.quantity - item.quantity;
          await tx
            .update(products)
            .set({ quantity: updatedQty, updatedAt: now })
            .where(eq(products.id, prod.id));

          stockEvents.push({
            productId: prod.id,
            slug: prod.slug,
            quantity: updatedQty,
            isUnlimited: false,
          });
        }

        const businessDate = formatBusinessDate(now, this.canteenTimezone);
        const seqRows = await tx
          .insert(orderSequences)
          .values({
            businessDate,
            lastSeq: 1,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: orderSequences.businessDate,
            set: {
              lastSeq: sql`${orderSequences.lastSeq} + 1`,
              updatedAt: now,
            },
          })
          .returning({ lastSeq: orderSequences.lastSeq });

        const pickupSequence = seqRows[0]?.lastSeq ?? 1;
        const orderNumber = formatOrderNumber(pickupSequence, businessDate);

        const insertedOrderRows = await tx
          .insert(orders)
          .values({
            orderNumber,
            pickupSequence,
            businessDate,
            userId: authUser?.id ?? null,
            subtotalMinor: pricing.subtotalMinor,
            discountMinor: pricing.discountMinor,
            totalAmountMinor: pricing.totalAmountMinor,
            status: 'pending',
            paymentMethod: input.paymentMethod,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        const createdOrder = insertedOrderRows[0];
        if (!createdOrder) {
          throw new Error('Failed to create order.');
        }

        const itemInserts: Array<typeof orderItems.$inferInsert> = [
          ...pricing.regularItems.map((item) => ({
            orderId: createdOrder.id,
            productId: item.productId,
            bundleId: null,
            productSlugSnapshot: item.slug,
            nameKeySnapshot: item.nameKey,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            isDiscount: false,
            createdAt: now,
          })),
          ...pricing.appliedBundles.map((bundle) => ({
            orderId: createdOrder.id,
            productId: null,
            bundleId: bundle.bundleId,
            productSlugSnapshot: bundle.slug,
            nameKeySnapshot: bundle.nameKey,
            quantity: bundle.qualifyingSets,
            unitPriceMinor: -bundle.singleSetDiscountMinor,
            isDiscount: true,
            createdAt: now,
          })),
        ];

        await tx.insert(orderItems).values(itemInserts);

        if (input.paymentMethod === 'wallet' && authUser && lockedUser) {
          const nextBalanceMinor = lockedUser.balanceMinor - pricing.totalAmountMinor;
          await tx
            .update(users)
            .set({ balanceMinor: nextBalanceMinor, updatedAt: now })
            .where(eq(users.id, authUser.id));

          const reason = `Order ${orderNumber}`;
          if (pricing.totalAmountMinor > 0) {
            await tx.insert(walletTransactions).values({
              userId: authUser.id,
              orderId: createdOrder.id,
              actorUserId: authUser.id,
              deltaMinor: -pricing.totalAmountMinor,
              balanceAfterMinor: nextBalanceMinor,
              reason,
              actorType: 'order',
              createdAt: now,
            });
          }

          walletBalanceMinor = nextBalanceMinor;
          walletDeltaEvent = {
            userId: authUser.id,
            balanceMinor: nextBalanceMinor,
            deltaMinor: -pricing.totalAmountMinor,
            reason,
          };
        }

        await tx.insert(auditLogs).values({
          actorUserId: authUser?.id ?? null,
          action: 'order.created',
          entityType: 'order',
          entityId: createdOrder.id,
          metadata: {
            orderNumber,
            paymentMethod: input.paymentMethod,
            totalAmountMinor: pricing.totalAmountMinor,
            discountMinor: pricing.discountMinor,
          },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        const [orderDto] = await this.hydrateOrderDtos(tx, [createdOrder]);
        if (!orderDto) {
          throw new Error('Failed to load newly created order.');
        }

        return {
          statusCode: 201,
          body: {
            order: orderDto,
            pricing,
            walletBalanceMinor,
            walletBalance: walletBalanceMinor !== null ? fromMinorUnits(walletBalanceMinor) : null,
          },
          afterCommit: () => {
            this.eventBus.emit('order.created', {
              orderId: createdOrder.id,
              orderNumber: createdOrder.orderNumber,
              pickupSequence: createdOrder.pickupSequence,
              businessDate: createdOrder.businessDate,
              userId: createdOrder.userId,
              status: createdOrder.status,
              paymentMethod: createdOrder.paymentMethod,
              totalAmountMinor: createdOrder.totalAmountMinor,
              createdAt: createdOrder.createdAt.toISOString(),
            });

            for (const stockEv of stockEvents) {
              this.eventBus.emit('product.stock_changed', stockEv);
            }

            if (walletDeltaEvent) {
              this.eventBus.emit('wallet.balance_changed', {
                ...walletDeltaEvent,
                actorType: 'order',
              });
            }
          },
        };
      },
    );
  }

  async getMyOrders(
    userId: string,
    query: MyOrdersQuery,
  ): Promise<{
    data: OrderDto[];
    meta: { limit: number; nextCursor: string | null; hasMore: boolean };
  }> {
    const db = this.requireDb();
    const conditions: SQL[] = [eq(orders.userId, userId)];

    if (query.status) {
      conditions.push(eq(orders.status, query.status));
    }

    if (query.cursor) {
      const decoded = decodeTimestampCursor(query.cursor);
      const cursorDate = new Date(decoded.createdAt);
      const cursorPredicate = or(
        lt(orders.createdAt, cursorDate),
        and(eq(orders.createdAt, cursorDate), lt(orders.id, decoded.id)),
      );
      if (cursorPredicate) {
        conditions.push(cursorPredicate);
      }
    }

    const rows = await db
      .select()
      .from(orders)
      .where(and(...conditions))
      .orderBy(desc(orders.createdAt), desc(orders.id))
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

    const data = await this.hydrateOrderDtos(db, pageRows);
    return {
      data,
      meta: {
        limit: query.limit,
        nextCursor,
        hasMore,
      },
    };
  }

  async getAdminOrders(query: AdminOrdersQuery): Promise<{
    data: OrderDto[];
    meta: { limit: number; nextCursor: string | null; hasMore: boolean };
  }> {
    const db = this.requireDb();
    const conditions: SQL[] = [];

    if (query.status) {
      conditions.push(eq(orders.status, query.status));
    }

    if (query.date) {
      conditions.push(eq(orders.businessDate, query.date));
    }

    if (query.q && query.q.trim().length > 0) {
      const trimmedQ = query.q.trim();
      const pattern = `%${trimmedQ}%`;
      const matchingUsers = await db
        .select({ id: users.id })
        .from(users)
        .where(ilike(users.email, pattern));
      const matchingUserIds = matchingUsers.map((u) => u.id);

      const searchBranches: SQL[] = [ilike(orders.orderNumber, pattern)];
      if (matchingUserIds.length > 0) {
        searchBranches.push(inArray(orders.userId, matchingUserIds));
      }

      const seqMatch = /^#?(\d+)$/.exec(trimmedQ);
      if (seqMatch?.[1]) {
        const parsedSeq = Number.parseInt(seqMatch[1], 10);
        if (Number.isSafeInteger(parsedSeq) && parsedSeq >= 1 && parsedSeq <= 2_147_483_647) {
          searchBranches.push(eq(orders.pickupSequence, parsedSeq));
        }
      }

      const searchPredicate =
        searchBranches.length === 1 ? searchBranches[0] : or(...searchBranches);
      if (searchPredicate) {
        conditions.push(searchPredicate);
      }
    }

    if (query.cursor) {
      const decoded = decodeTimestampCursor(query.cursor);
      const cursorDate = new Date(decoded.createdAt);
      const cursorPredicate = or(
        lt(orders.createdAt, cursorDate),
        and(eq(orders.createdAt, cursorDate), lt(orders.id, decoded.id)),
      );
      if (cursorPredicate) {
        conditions.push(cursorPredicate);
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = await db
      .select()
      .from(orders)
      .where(whereClause)
      .orderBy(desc(orders.createdAt), desc(orders.id))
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

    const data = await this.hydrateOrderDtos(db, pageRows);
    return {
      data,
      meta: {
        limit: query.limit,
        nextCursor,
        hasMore,
      },
    };
  }

  private async cancelOrderInTransaction(
    tx: DbTransaction,
    params: {
      orderId: string;
      actorUserId: string;
      actorRole: UserRole;
      reason?: string;
      ctx: RequestContext;
    },
  ): Promise<{
    order: OrderDto;
    previousStatus: OrderStatus;
    stockEvents: Array<{ productId: string; slug: string; quantity: number; isUnlimited: boolean }>;
    walletEvent?: {
      userId: string;
      balanceMinor: number;
      deltaMinor: number;
      reason: string;
    };
  }> {
    const orderRows = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, params.orderId))
      .for('update');
    const existing = orderRows[0];
    if (!existing) {
      throw new NotFoundError('Order not found.', 'ORDER_NOT_FOUND');
    }

    const previousStatus = existing.status;
    assertCanCancelOrder({
      status: previousStatus,
      orderUserId: existing.userId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
    });

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, existing.id));

    const restoreQtyByProductId = new Map<string, number>();
    for (const item of items) {
      if (!item.isDiscount && item.productId !== null && item.quantity > 0) {
        const prev = restoreQtyByProductId.get(item.productId) ?? 0;
        restoreQtyByProductId.set(item.productId, prev + item.quantity);
      }
    }

    const now = new Date();
    const stockEvents: Array<{
      productId: string;
      slug: string;
      quantity: number;
      isUnlimited: boolean;
    }> = [];

    const sortedRestoreIds = [...restoreQtyByProductId.keys()].sort();
    if (sortedRestoreIds.length > 0) {
      const lockedProducts = await tx
        .select()
        .from(products)
        .where(inArray(products.id, sortedRestoreIds))
        .orderBy(asc(products.id))
        .for('update');

      for (const prod of lockedProducts) {
        if (prod.isUnlimited) {
          continue;
        }
        const restoreQty = restoreQtyByProductId.get(prod.id) ?? 0;
        if (restoreQty <= 0) {
          continue;
        }
        const nextQty = prod.quantity + restoreQty;
        await tx
          .update(products)
          .set({ quantity: nextQty, updatedAt: now })
          .where(eq(products.id, prod.id));

        stockEvents.push({
          productId: prod.id,
          slug: prod.slug,
          quantity: nextQty,
          isUnlimited: false,
        });
      }
    }

    const normalizedReason =
      params.reason && params.reason.trim().length > 0 ? params.reason.trim() : null;

    const updatedOrderRows = await tx
      .update(orders)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledBy: params.actorUserId,
        cancelReason: normalizedReason,
        updatedAt: now,
      })
      .where(eq(orders.id, existing.id))
      .returning();

    const updatedOrder = updatedOrderRows[0];
    if (!updatedOrder) {
      throw new Error('Failed to update cancelled order.');
    }

    let walletEvent:
      { userId: string; balanceMinor: number; deltaMinor: number; reason: string } | undefined;

    if (
      existing.paymentMethod === 'wallet' &&
      existing.userId !== null &&
      existing.totalAmountMinor > 0
    ) {
      const userRows = await tx
        .select()
        .from(users)
        .where(eq(users.id, existing.userId))
        .for('update');
      const owner = userRows[0];
      if (owner) {
        const nextBalanceMinor = owner.balanceMinor + existing.totalAmountMinor;
        await tx
          .update(users)
          .set({ balanceMinor: nextBalanceMinor, updatedAt: now })
          .where(eq(users.id, owner.id));

        const refundReason = `Refund for cancelled order ${existing.orderNumber}`;
        await tx.insert(walletTransactions).values({
          userId: owner.id,
          orderId: existing.id,
          actorUserId: params.actorUserId,
          deltaMinor: existing.totalAmountMinor,
          balanceAfterMinor: nextBalanceMinor,
          reason: refundReason,
          actorType: 'refund',
          createdAt: now,
        });

        walletEvent = {
          userId: owner.id,
          balanceMinor: nextBalanceMinor,
          deltaMinor: existing.totalAmountMinor,
          reason: refundReason,
        };
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: params.actorUserId,
      action: 'order.cancelled',
      entityType: 'order',
      entityId: existing.id,
      metadata: {
        orderNumber: existing.orderNumber,
        previousStatus,
        reason: normalizedReason,
        refundedMinor: walletEvent?.deltaMinor ?? 0,
      },
      ipAddress: params.ctx.ipAddress ?? null,
      requestId: params.ctx.requestId ?? null,
    });

    const [dto] = await this.hydrateOrderDtos(tx, [updatedOrder]);
    if (!dto) {
      throw new Error('Failed to load cancelled order.');
    }

    return {
      order: dto,
      previousStatus,
      stockEvents,
      walletEvent,
    };
  }

  private emitCancellationEvents(result: {
    order: OrderDto;
    previousStatus: OrderStatus;
    stockEvents: Array<{ productId: string; slug: string; quantity: number; isUnlimited: boolean }>;
    walletEvent?: { userId: string; balanceMinor: number; deltaMinor: number; reason: string };
  }): void {
    this.eventBus.emit('order.status_changed', {
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      pickupSequence: result.order.pickupSequence,
      userId: result.order.userId,
      previousStatus: result.previousStatus,
      status: 'cancelled',
      updatedAt: result.order.updatedAt,
    });

    for (const stockEv of result.stockEvents) {
      this.eventBus.emit('product.stock_changed', stockEv);
    }

    if (result.walletEvent) {
      this.eventBus.emit('wallet.balance_changed', {
        ...result.walletEvent,
        actorType: 'refund',
      });
    }
  }

  async cancelOrder(
    orderId: string,
    actorUserId: string,
    actorRole: UserRole,
    reason: string | undefined,
    ctx: RequestContext,
  ): Promise<OrderDto> {
    const db = this.requireDb();
    const result = await db.transaction(async (tx) =>
      this.cancelOrderInTransaction(tx, {
        orderId,
        actorUserId,
        actorRole,
        reason,
        ctx,
      }),
    );

    this.emitCancellationEvents(result);
    return result.order;
  }

  async updateOrderStatus(
    orderId: string,
    targetStatus: OrderStatus,
    actorUserId: string,
    actorRole: UserRole,
    cancelReason: string | undefined,
    ctx: RequestContext,
  ): Promise<OrderDto> {
    if (targetStatus === 'cancelled') {
      return this.cancelOrder(orderId, actorUserId, actorRole, cancelReason, ctx);
    }

    const db = this.requireDb();
    const txOutcome = await db.transaction(async (tx) => {
      const orderRows = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      const existing = orderRows[0];
      if (!existing) {
        throw new NotFoundError('Order not found.', 'ORDER_NOT_FOUND');
      }

      const previousStatus = existing.status;
      assertValidStatusTransition(previousStatus, targetStatus);

      const now = new Date();
      const triggerReady =
        shouldTriggerReadyNotification(previousStatus, targetStatus) &&
        existing.readyNotifiedAt === null;

      const updatedRows = await tx
        .update(orders)
        .set({
          status: targetStatus,
          ...(triggerReady ? { readyNotifiedAt: now } : {}),
          updatedAt: now,
        })
        .where(eq(orders.id, orderId))
        .returning();

      const updatedOrder = updatedRows[0];
      if (!updatedOrder) {
        throw new Error('Failed to update order status.');
      }

      await tx.insert(auditLogs).values({
        actorUserId,
        action: 'order.status_updated',
        entityType: 'order',
        entityId: updatedOrder.id,
        metadata: {
          orderNumber: updatedOrder.orderNumber,
          previousStatus,
          status: targetStatus,
          triggeredReadyNotification: triggerReady,
        },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      const [dto] = await this.hydrateOrderDtos(tx, [updatedOrder]);
      if (!dto) {
        throw new Error('Failed to load updated order.');
      }

      let readyEvent: OrderReadyEvent | null = null;
      if (triggerReady) {
        readyEvent = {
          orderId: dto.id,
          orderNumber: dto.orderNumber,
          pickupSequence: dto.pickupSequence,
          userId: dto.userId,
          items: dto.items.map((item) => ({
            productSlugSnapshot: item.productSlug,
            nameKeySnapshot: item.nameKey,
            quantity: item.quantity,
            isDiscount: item.isDiscount,
          })),
        };
      }

      return { dto, previousStatus, readyEvent };
    });

    this.eventBus.emit('order.status_changed', {
      orderId: txOutcome.dto.id,
      orderNumber: txOutcome.dto.orderNumber,
      pickupSequence: txOutcome.dto.pickupSequence,
      userId: txOutcome.dto.userId,
      previousStatus: txOutcome.previousStatus,
      status: txOutcome.dto.status,
      updatedAt: txOutcome.dto.updatedAt,
    });

    if (txOutcome.readyEvent) {
      await this.eventBus.emitAndWait('order.ready', txOutcome.readyEvent);
    }

    return txOutcome.dto;
  }
}
