import { pgEnum } from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['student', 'staff', 'admin']);

export const orderStatusEnum = pgEnum('order_status', [
  'pending',
  'preparing',
  'ready',
  'delivered',
  'cancelled',
]);

export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'card', 'wallet']);

export const pushPlatformEnum = pgEnum('push_platform', ['android', 'ios', 'web']);

export const idempotencyStatusEnum = pgEnum('idempotency_status', ['in_progress', 'completed']);
