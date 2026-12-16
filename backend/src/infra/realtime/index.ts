import type { FastifyBaseLogger } from 'fastify';

import { InMemoryRealtimeBroker } from './in-memory-realtime.broker.js';
import type { RealtimeBroker } from './realtime-broker.port.js';

export { InMemoryRealtimeBroker } from './in-memory-realtime.broker.js';
export type {
  RealtimeBroker,
  RealtimeEnvelope,
  RoomMessageHandler,
  RoomName,
} from './realtime-broker.port.js';

export function createRealtimeBroker(logger?: Pick<FastifyBaseLogger, 'error'>): RealtimeBroker {
  return new InMemoryRealtimeBroker(logger);
}
