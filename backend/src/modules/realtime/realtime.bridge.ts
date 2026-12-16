import type { RealtimeBroker } from '../../infra/realtime/realtime-broker.port.js';
import type { DomainEventBus } from '../../shared/events/event-bus.js';
import { fromMinorUnits } from '../../shared/money.js';
import {
  ADMIN_KDS_ROOM,
  createRealtimeEnvelope,
  PUBLIC_CATALOG_ROOM,
  userRoom,
} from './realtime.protocol.js';

export interface RealtimeBridgeDeps {
  eventBus: DomainEventBus;
  broker: RealtimeBroker;
}

export interface RealtimeBridgeHandle {
  close: () => void;
}

export function attachRealtimeBridge(deps: RealtimeBridgeDeps): RealtimeBridgeHandle {
  const { eventBus, broker } = deps;

  const unsubscribes = [
    eventBus.on('catalog.version_changed', (ev) => {
      broker.publish(
        PUBLIC_CATALOG_ROOM,
        createRealtimeEnvelope('catalog.version_changed', {
          version: ev.version,
          reason: ev.reason,
        }),
      );
    }),

    eventBus.on('settings.changed', (ev) => {
      const canteenChanged = !ev.changed || ev.changed.canteenOpen;
      const paymentMethodsChanged = !ev.changed || ev.changed.paymentMethods;

      if (canteenChanged) {
        broker.publish(
          PUBLIC_CATALOG_ROOM,
          createRealtimeEnvelope('canteen.status_changed', {
            canteenOpen: ev.canteenOpen,
          }),
        );
      }

      if (paymentMethodsChanged) {
        broker.publish(
          PUBLIC_CATALOG_ROOM,
          createRealtimeEnvelope('payment_methods.changed', {
            paymentMethods: ev.paymentMethods,
          }),
        );
      }
    }),

    eventBus.on('product.stock_changed', (ev) => {
      broker.publish(
        PUBLIC_CATALOG_ROOM,
        createRealtimeEnvelope('product.stock_changed', {
          productId: ev.productId,
          slug: ev.slug,
          quantity: ev.quantity,
          isUnlimited: ev.isUnlimited,
        }),
      );
    }),

    eventBus.on('order.created', (ev) => {
      const totalAmount = fromMinorUnits(ev.totalAmountMinor);
      if (ev.userId !== null) {
        broker.publish(
          userRoom(ev.userId),
          createRealtimeEnvelope('order.created', {
            orderId: ev.orderId,
            orderNumber: ev.orderNumber,
            pickupSequence: ev.pickupSequence,
            businessDate: ev.businessDate,
            status: ev.status,
            paymentMethod: ev.paymentMethod,
            totalAmountMinor: ev.totalAmountMinor,
            totalAmount,
            createdAt: ev.createdAt,
          }),
        );
      }

      broker.publish(
        ADMIN_KDS_ROOM,
        createRealtimeEnvelope('kds.order_created', {
          orderId: ev.orderId,
          orderNumber: ev.orderNumber,
          pickupSequence: ev.pickupSequence,
          businessDate: ev.businessDate,
          userId: ev.userId,
          status: ev.status,
          paymentMethod: ev.paymentMethod,
          totalAmountMinor: ev.totalAmountMinor,
          totalAmount,
          createdAt: ev.createdAt,
        }),
      );
    }),

    eventBus.on('order.status_changed', (ev) => {
      if (ev.userId !== null) {
        broker.publish(
          userRoom(ev.userId),
          createRealtimeEnvelope('order.status_changed', {
            orderId: ev.orderId,
            orderNumber: ev.orderNumber,
            pickupSequence: ev.pickupSequence,
            previousStatus: ev.previousStatus,
            status: ev.status,
            updatedAt: ev.updatedAt,
          }),
        );
      }

      broker.publish(
        ADMIN_KDS_ROOM,
        createRealtimeEnvelope('kds.order_updated', {
          orderId: ev.orderId,
          orderNumber: ev.orderNumber,
          pickupSequence: ev.pickupSequence,
          userId: ev.userId,
          previousStatus: ev.previousStatus,
          status: ev.status,
          updatedAt: ev.updatedAt,
        }),
      );
    }),

    eventBus.on('wallet.balance_changed', (ev) => {
      const balance = fromMinorUnits(ev.balanceMinor);
      const delta = fromMinorUnits(ev.deltaMinor);

      broker.publish(
        userRoom(ev.userId),
        createRealtimeEnvelope('wallet.balance_changed', {
          userId: ev.userId,
          balanceMinor: ev.balanceMinor,
          balance,
          deltaMinor: ev.deltaMinor,
          delta,
          reason: ev.reason,
          actorType: ev.actorType,
        }),
      );

      if (ev.actorType === 'admin') {
        broker.publish(
          ADMIN_KDS_ROOM,
          createRealtimeEnvelope('admin.wallet_adjusted', {
            userId: ev.userId,
            balanceMinor: ev.balanceMinor,
            balance,
            deltaMinor: ev.deltaMinor,
            delta,
            reason: ev.reason,
            actorType: ev.actorType,
          }),
        );
      }
    }),
  ];

  let closed = false;
  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    },
  };
}
