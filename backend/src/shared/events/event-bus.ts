import type { FastifyBaseLogger } from 'fastify';

export type OrderLifecycleStatus = 'pending' | 'preparing' | 'ready' | 'delivered' | 'cancelled';
export type PaymentMethodType = 'cash' | 'card' | 'wallet';

export interface OrderCreatedEvent {
  orderId: string;
  orderNumber: string;
  pickupSequence: number;
  businessDate: string;
  userId: string | null;
  status: OrderLifecycleStatus;
  paymentMethod: PaymentMethodType;
  totalAmountMinor: number;
  createdAt: string;
}

export interface OrderStatusChangedEvent {
  orderId: string;
  orderNumber: string;
  pickupSequence: number;
  userId: string | null;
  previousStatus: OrderLifecycleStatus;
  status: OrderLifecycleStatus;
  updatedAt: string;
}

export interface OrderReadyEvent {
  orderId: string;
  orderNumber: string;
  pickupSequence: number;
  userId: string | null;
  items: ReadonlyArray<{
    productSlugSnapshot: string;
    nameKeySnapshot: string;
    quantity: number;
    isDiscount: boolean;
  }>;
}

export interface ProductStockChangedEvent {
  productId: string;
  slug: string;
  quantity: number;
  isUnlimited: boolean;
}

export interface CatalogVersionChangedEvent {
  version: number;
  reason: string;
}

export interface SettingsChangedEvent {
  canteenOpen: boolean;
  paymentMethods: {
    cash: boolean;
    card: boolean;
    wallet: boolean;
  };
  currencySymbol: string;
  changed?: {
    canteenOpen: boolean;
    paymentMethods: boolean;
    currencySymbol: boolean;
  };
}

export interface WalletBalanceChangedEvent {
  userId: string;
  balanceMinor: number;
  deltaMinor: number;
  reason: string;
  actorType: string;
}

export interface DomainEventMap {
  'order.created': OrderCreatedEvent;
  'order.status_changed': OrderStatusChangedEvent;
  'order.ready': OrderReadyEvent;
  'product.stock_changed': ProductStockChangedEvent;
  'catalog.version_changed': CatalogVersionChangedEvent;
  'settings.changed': SettingsChangedEvent;
  'wallet.balance_changed': WalletBalanceChangedEvent;
}

export type DomainEventHandler<K extends keyof DomainEventMap> = (
  payload: DomainEventMap[K],
) => void | Promise<void>;

export interface DomainEventBusOptions {
  logger?: Pick<FastifyBaseLogger, 'error'>;
}

export class DomainEventBus {
  private readonly listeners = new Map<
    keyof DomainEventMap,
    Set<(payload: never) => void | Promise<void>>
  >();
  private readonly logger?: Pick<FastifyBaseLogger, 'error'>;

  constructor(options: DomainEventBusOptions = {}) {
    this.logger = options.logger;
  }

  on<K extends keyof DomainEventMap>(event: K, handler: DomainEventHandler<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }

    const wrapped = handler as (payload: never) => void | Promise<void>;
    set.add(wrapped);

    return () => {
      set.delete(wrapped);
    };
  }

  emit<K extends keyof DomainEventMap>(event: K, payload: DomainEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) {
      return;
    }

    for (const handler of [...set]) {
      void Promise.resolve()
        .then(() => (handler as DomainEventHandler<K>)(payload))
        .catch((err: unknown) => {
          this.logger?.error({ err, event: 'domain_event_handler_failed', domainEvent: event });
        });
    }
  }

  async emitAndWait<K extends keyof DomainEventMap>(
    event: K,
    payload: DomainEventMap[K],
  ): Promise<void> {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) {
      return;
    }

    const results = await Promise.allSettled(
      [...set].map((handler) =>
        Promise.resolve().then(() => (handler as DomainEventHandler<K>)(payload)),
      ),
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger?.error({
          err: result.reason,
          event: 'domain_event_handler_failed',
          domainEvent: event,
        });
      }
    }
  }
}
