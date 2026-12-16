import { describe, expect, it } from 'vitest';

import {
  assertCanCancelOrder,
  assertValidStatusTransition,
  shouldTriggerReadyNotification,
} from '../../src/modules/orders/order-state-machine.js';

describe('order state machine', () => {
  it('enforces valid lifecycle transitions and rejects invalid or terminal jumps', () => {
    expect(() => {
      assertValidStatusTransition('pending', 'preparing');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('pending', 'cancelled');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('preparing', 'delivered');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('preparing', 'cancelled');
    }).not.toThrow();

    for (const [from, to] of [
      ['pending', 'delivered'],
      ['pending', 'pending'],
      ['preparing', 'pending'],
      ['delivered', 'preparing'],
      ['delivered', 'cancelled'],
      ['cancelled', 'pending'],
      ['cancelled', 'preparing'],
    ] as const) {
      expect(() => {
        assertValidStatusTransition(from, to);
      }).toThrow(/Cannot transition order/);
    }
  });

  it('triggers ready notification only on transition into delivered', () => {
    expect(shouldTriggerReadyNotification('preparing', 'delivered')).toBe(true);
    expect(shouldTriggerReadyNotification('delivered', 'delivered')).toBe(false);
    expect(shouldTriggerReadyNotification('pending', 'preparing')).toBe(false);
    expect(shouldTriggerReadyNotification('preparing', 'cancelled')).toBe(false);
  });

  it('enforces role-specific cancellation rules', () => {
    expect(() => {
      assertCanCancelOrder({
        status: 'pending',
        orderUserId: 'student-1',
        actorUserId: 'student-1',
        actorRole: 'student',
      });
    }).not.toThrow();

    expect(() => {
      assertCanCancelOrder({
        status: 'preparing',
        orderUserId: 'student-1',
        actorUserId: 'student-1',
        actorRole: 'student',
      });
    }).toThrow(/being prepared/i);

    expect(() => {
      assertCanCancelOrder({
        status: 'pending',
        orderUserId: 'student-1',
        actorUserId: 'student-2',
        actorRole: 'student',
      });
    }).toThrow(/own orders/i);

    expect(() => {
      assertCanCancelOrder({
        status: 'preparing',
        orderUserId: 'student-1',
        actorUserId: 'staff-1',
        actorRole: 'staff',
      });
    }).not.toThrow();

    expect(() => {
      assertCanCancelOrder({
        status: 'preparing',
        orderUserId: null,
        actorUserId: 'admin-1',
        actorRole: 'admin',
      });
    }).not.toThrow();

    expect(() => {
      assertCanCancelOrder({
        status: 'delivered',
        orderUserId: 'student-1',
        actorUserId: 'admin-1',
        actorRole: 'admin',
      });
    }).toThrow(/cannot be cancelled/i);
  });
});
