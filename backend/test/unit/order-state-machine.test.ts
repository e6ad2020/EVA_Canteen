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
      assertValidStatusTransition('preparing', 'ready');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('preparing', 'cancelled');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('ready', 'delivered');
    }).not.toThrow();
    expect(() => {
      assertValidStatusTransition('ready', 'cancelled');
    }).not.toThrow();

    for (const [from, to] of [
      ['pending', 'ready'],
      ['pending', 'delivered'],
      ['pending', 'pending'],
      ['preparing', 'delivered'],
      ['preparing', 'pending'],
      ['ready', 'preparing'],
      ['ready', 'pending'],
      ['delivered', 'ready'],
      ['delivered', 'preparing'],
      ['delivered', 'cancelled'],
      ['cancelled', 'pending'],
      ['cancelled', 'preparing'],
      ['cancelled', 'ready'],
    ] as const) {
      expect(() => {
        assertValidStatusTransition(from, to);
      }).toThrow(/Cannot transition order/);
    }
  });

  it('triggers ready notification only on transition into ready', () => {
    expect(shouldTriggerReadyNotification('preparing', 'ready')).toBe(true);
    expect(shouldTriggerReadyNotification('ready', 'ready')).toBe(false);
    expect(shouldTriggerReadyNotification('ready', 'delivered')).toBe(false);
    expect(shouldTriggerReadyNotification('pending', 'preparing')).toBe(false);
    expect(shouldTriggerReadyNotification('preparing', 'cancelled')).toBe(false);
    expect(shouldTriggerReadyNotification('ready', 'cancelled')).toBe(false);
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
        status: 'ready',
        orderUserId: 'student-1',
        actorUserId: 'student-1',
        actorRole: 'student',
      });
    }).toThrow(/ready for pickup/i);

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
        status: 'ready',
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
