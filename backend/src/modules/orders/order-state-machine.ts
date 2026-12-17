import { ConflictError, ForbiddenError } from '../../shared/errors/app-error.js';
import type { UserRole } from '../auth/auth.types.js';

export const ORDER_STATUSES = ['pending', 'preparing', 'ready', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ALLOWED_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export function assertValidStatusTransition(current: OrderStatus, next: OrderStatus): void {
  const allowed = ALLOWED_STATUS_TRANSITIONS[current];
  if (!allowed.includes(next)) {
    throw new ConflictError(
      `Cannot transition order from "${current}" to "${next}".`,
      'INVALID_ORDER_TRANSITION',
      { currentStatus: current, targetStatus: next },
    );
  }
}

export function assertCanCancelOrder(params: {
  status: OrderStatus;
  orderUserId: string | null;
  actorUserId: string;
  actorRole: UserRole;
}): void {
  if (params.status === 'delivered' || params.status === 'cancelled') {
    throw new ConflictError(
      `Order with status "${params.status}" cannot be cancelled.`,
      'INVALID_ORDER_TRANSITION',
      { currentStatus: params.status },
    );
  }

  if (params.actorRole === 'staff' || params.actorRole === 'admin') {
    return;
  }

  if (!params.orderUserId || params.orderUserId !== params.actorUserId) {
    throw new ForbiddenError('You can only cancel your own orders.', 'FORBIDDEN');
  }

  if (params.status === 'preparing' || params.status === 'ready') {
    throw new ForbiddenError(
      'Orders currently being prepared or ready for pickup cannot be cancelled by students.',
      'CANNOT_CANCEL_PREPARING_ORDER',
    );
  }
}

export function shouldTriggerReadyNotification(previous: OrderStatus, next: OrderStatus): boolean {
  return previous !== 'ready' && next === 'ready';
}
