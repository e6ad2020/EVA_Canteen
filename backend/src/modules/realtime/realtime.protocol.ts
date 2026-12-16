import { z } from 'zod';

import type { RealtimeEnvelope, RoomName } from '../../infra/realtime/realtime-broker.port.js';

export const WS_PATH = '/ws/v1';
export const WS_PROTOCOL_VERSION = 1 as const;
export const PUBLIC_CATALOG_ROOM: RoomName = 'public:catalog';
export const ADMIN_KDS_ROOM: RoomName = 'admin:kds';

export function userRoom(userId: string): `user:${string}` {
  return `user:${userId}`;
}

export const WS_CLOSE_CODES = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  UNSUPPORTED_DATA: 1003,
  POLICY_VIOLATION: 1008,
  MESSAGE_TOO_BIG: 1009,
} as const;

export function createRealtimeEnvelope<TEvent extends string, TData>(
  event: TEvent,
  data: TData,
  now = new Date(),
): RealtimeEnvelope<TEvent, TData> {
  return {
    event,
    v: WS_PROTOCOL_VERSION,
    ts: now.toISOString(),
    data,
  };
}

export const clientAuthMessageSchema = z
  .object({
    type: z.literal('auth'),
    token: z.string().trim().min(1).max(4096),
  })
  .strict();

export const clientUnauthMessageSchema = z
  .object({
    type: z.literal('unauth'),
  })
  .strict();

export const clientPingMessageSchema = z
  .object({
    type: z.literal('ping'),
  })
  .strict();

export const clientWsMessageSchema = z.discriminatedUnion('type', [
  clientAuthMessageSchema,
  clientUnauthMessageSchema,
  clientPingMessageSchema,
]);

export type ClientWsMessage = z.infer<typeof clientWsMessageSchema>;

export type ParsedClientWsMessage =
  | {
      ok: true;
      message: ClientWsMessage;
    }
  | {
      ok: false;
      code: 'INVALID_MESSAGE' | 'UNSUPPORTED_MESSAGE_TYPE';
      message: string;
    };

export function parseClientWsMessage(rawText: string): ParsedClientWsMessage {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'WebSocket message must be valid JSON.',
    };
  }

  const result = clientWsMessageSchema.safeParse(parsedJson);
  if (result.success) {
    return {
      ok: true,
      message: result.data,
    };
  }

  if (
    typeof parsedJson === 'object' &&
    parsedJson !== null &&
    !Array.isArray(parsedJson) &&
    'type' in parsedJson
  ) {
    const rawType = (parsedJson as Record<string, unknown>)['type'];
    if (
      typeof rawType === 'string' &&
      rawType !== 'auth' &&
      rawType !== 'unauth' &&
      rawType !== 'ping'
    ) {
      return {
        ok: false,
        code: 'UNSUPPORTED_MESSAGE_TYPE',
        message: 'WebSocket is push-only. Use REST /api/v1 endpoints for mutations.',
      };
    }
  }

  return {
    ok: false,
    code: 'INVALID_MESSAGE',
    message: 'Invalid WebSocket message payload.',
  };
}

export class SlidingWindowRateLimiter {
  private readonly maxMessages: number;
  private readonly windowMs: number;
  private readonly timestamps: number[] = [];

  constructor(maxMessages = 20, windowMs = 10_000) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
  }

  consume(nowMs = Date.now()): { allowed: boolean; remaining: number; retryAfterMs: number } {
    const cutoff = nowMs - this.windowMs;
    while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) <= cutoff) {
      this.timestamps.shift();
    }

    if (this.timestamps.length >= this.maxMessages) {
      const oldest = this.timestamps[0] ?? nowMs;
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1, oldest + this.windowMs - nowMs),
      };
    }

    this.timestamps.push(nowMs);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxMessages - this.timestamps.length),
      retryAfterMs: 0,
    };
  }

  reset(): void {
    this.timestamps.length = 0;
  }
}
