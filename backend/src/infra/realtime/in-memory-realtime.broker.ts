import type { FastifyBaseLogger } from 'fastify';

import type {
  RealtimeBroker,
  RealtimeEnvelope,
  RoomMessageHandler,
  RoomName,
} from './realtime-broker.port.js';

export class InMemoryRealtimeBroker implements RealtimeBroker {
  public readonly driver = 'in-memory' as const;
  private readonly subscribers = new Set<RoomMessageHandler>();
  private readonly logger?: Pick<FastifyBaseLogger, 'error'>;

  constructor(logger?: Pick<FastifyBaseLogger, 'error'>) {
    this.logger = logger;
  }

  publish(room: RoomName, envelope: RealtimeEnvelope): void {
    if (this.subscribers.size === 0) {
      return;
    }

    for (const handler of [...this.subscribers]) {
      try {
        handler(room, envelope);
      } catch (err: unknown) {
        this.logger?.error({
          err,
          event: 'realtime_broker_subscriber_failed',
          room,
          wsEvent: envelope.event,
        });
      }
    }
  }

  subscribe(handler: RoomMessageHandler): () => void {
    this.subscribers.add(handler);
    return () => {
      this.subscribers.delete(handler);
    };
  }

  close(): Promise<void> {
    this.subscribers.clear();
    return Promise.resolve();
  }
}
