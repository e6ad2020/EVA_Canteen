import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';
import WebSocket, { WebSocketServer, type RawData } from 'ws';

import type {
  RealtimeBroker,
  RealtimeEnvelope,
  RoomName,
} from '../../infra/realtime/realtime-broker.port.js';
import { AppError, UnauthorizedError } from '../../shared/errors/app-error.js';
import type { AuthenticatedUser } from '../../shared/http/fastify.d.js';
import type { AccessTokenPayload } from '../../shared/security/jwt.js';
import {
  ADMIN_KDS_ROOM,
  createRealtimeEnvelope,
  parseClientWsMessage,
  PUBLIC_CATALOG_ROOM,
  SlidingWindowRateLimiter,
  userRoom,
  WS_CLOSE_CODES,
  WS_PATH,
} from './realtime.protocol.js';

const DEFAULT_MAX_PAYLOAD_BYTES = 16_384; // 16 KiB cap for auth/ping control frames
const DEFAULT_AUTH_TIMEOUT_MS = 5_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_MAX_BUFFERED_AMOUNT_BYTES = 262_144; // 256 KiB per-socket backpressure cap
const DEFAULT_RATE_LIMIT_MAX_MESSAGES = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10_000;
const DEFAULT_RATE_LIMIT_CLOSE_AFTER_VIOLATIONS = 5;
const DEFAULT_DRAIN_TIMEOUT_MS = 1_500;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export interface RealtimeGatewayConfig {
  path?: string;
  maxPayloadBytes?: number;
  authTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  maxBufferedAmountBytes?: number;
  rateLimitMaxMessages?: number;
  rateLimitWindowMs?: number;
  rateLimitCloseAfterViolations?: number;
  drainTimeoutMs?: number;
}

export interface RealtimeGatewayDeps {
  server: Server;
  broker: RealtimeBroker;
  verifyAccessToken: (token: string) => Promise<AccessTokenPayload>;
  findActiveUserById: (id: string) => Promise<AuthenticatedUser | null>;
  isOriginAllowed: (origin: string | undefined) => boolean;
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  config?: RealtimeGatewayConfig;
}

interface ClientState {
  id: string;
  ws: WebSocket;
  rooms: Set<RoomName>;
  user: AuthenticatedUser | null;
  tokenExpiresAtMs: number | null;
  isAlive: boolean;
  closed: boolean;
  authEpoch: number;
  hasAttemptedAuth: boolean;
  initialAuthTimer: NodeJS.Timeout | null;
  tokenExpiryTimer: NodeJS.Timeout | null;
  rateLimiter: SlidingWindowRateLimiter;
  rateLimitViolations: number;
}

function extractUpgradePathname(rawUrl: string | undefined): string {
  if (!rawUrl) {
    return '';
  }
  const queryIndex = rawUrl.indexOf('?');
  return queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
}

function rawDataToUtf8(rawData: RawData): string {
  if (Buffer.isBuffer(rawData)) {
    return rawData.toString('utf8');
  }
  if (Array.isArray(rawData)) {
    return Buffer.concat(rawData).toString('utf8');
  }
  return Buffer.from(rawData).toString('utf8');
}

export class RealtimeGateway {
  private readonly server: Server;
  private readonly broker: RealtimeBroker;
  private readonly verifyAccessToken: (token: string) => Promise<AccessTokenPayload>;
  private readonly findActiveUserById: (id: string) => Promise<AuthenticatedUser | null>;
  private readonly isOriginAllowed: (origin: string | undefined) => boolean;
  private readonly logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;

  private readonly path: string;
  private readonly authTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxBufferedAmountBytes: number;
  private readonly rateLimitMaxMessages: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateLimitCloseAfterViolations: number;
  private readonly drainTimeoutMs: number;

  private readonly wss: WebSocketServer;
  private readonly clients = new Map<string, ClientState>();
  private readonly rooms = new Map<RoomName, Set<ClientState>>();
  private readonly brokerUnsubscribe: () => void;
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly boundUpgradeHandler: (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => void;

  private closing = false;
  private closePromise: Promise<void> | null = null;

  constructor(deps: RealtimeGatewayDeps) {
    this.server = deps.server;
    this.broker = deps.broker;
    this.verifyAccessToken = deps.verifyAccessToken;
    this.findActiveUserById = deps.findActiveUserById;
    this.isOriginAllowed = deps.isOriginAllowed;
    this.logger = deps.logger;

    const cfg = deps.config ?? {};
    this.path = cfg.path ?? WS_PATH;
    const maxPayloadBytes = cfg.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
    this.authTimeoutMs = cfg.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
    this.heartbeatIntervalMs = cfg.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.maxBufferedAmountBytes = cfg.maxBufferedAmountBytes ?? DEFAULT_MAX_BUFFERED_AMOUNT_BYTES;
    this.rateLimitMaxMessages = cfg.rateLimitMaxMessages ?? DEFAULT_RATE_LIMIT_MAX_MESSAGES;
    this.rateLimitWindowMs = cfg.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
    this.rateLimitCloseAfterViolations =
      cfg.rateLimitCloseAfterViolations ?? DEFAULT_RATE_LIMIT_CLOSE_AFTER_VIOLATIONS;
    this.drainTimeoutMs = cfg.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: maxPayloadBytes,
      perMessageDeflate: false,
    });

    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      this.handleConnection(ws, req);
    });

    this.wss.on('error', (err: Error) => {
      this.logger?.error({ err, event: 'ws_server_error' });
    });

    this.brokerUnsubscribe = this.broker.subscribe((room, envelope) => {
      this.broadcastToRoom(room, envelope);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeatSweep();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();

    this.boundUpgradeHandler = (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    };
    this.server.on('upgrade', this.boundUpgradeHandler);
  }

  getStats(): { totalConnections: number; roomCounts: Record<string, number> } {
    const roomCounts: Record<string, number> = {};
    for (const [room, members] of this.rooms.entries()) {
      roomCounts[room] = members.size;
    }
    return {
      totalConnections: this.clients.size,
      roomCounts,
    };
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const pathname = extractUpgradePathname(req.url);
    if (pathname !== this.path) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (this.closing) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    if (!this.isOriginAllowed(origin)) {
      this.logger?.warn({
        event: 'ws_origin_rejected',
        origin: origin ?? null,
        path: pathname,
      });
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
  }

  private handleConnection(ws: WebSocket, _req: IncomingMessage): void {
    if (this.closing) {
      ws.close(WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
      return;
    }

    const client: ClientState = {
      id: crypto.randomUUID(),
      ws,
      rooms: new Set(),
      user: null,
      tokenExpiresAtMs: null,
      isAlive: true,
      closed: false,
      authEpoch: 0,
      hasAttemptedAuth: false,
      initialAuthTimer: null,
      tokenExpiryTimer: null,
      rateLimiter: new SlidingWindowRateLimiter(this.rateLimitMaxMessages, this.rateLimitWindowMs),
      rateLimitViolations: 0,
    };

    this.clients.set(client.id, client);
    this.joinRoom(client, PUBLIC_CATALOG_ROOM);

    this.sendEnvelopeToClient(
      client,
      createRealtimeEnvelope('system.connected', {
        authenticated: false,
        rooms: this.getSortedRooms(client),
        authTimeoutMs: this.authTimeoutMs,
      }),
    );

    client.initialAuthTimer = setTimeout(() => {
      client.initialAuthTimer = null;
      if (client.closed || client.hasAttemptedAuth || client.user !== null) {
        return;
      }
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('auth.fallback', {
          mode: 'public',
          rooms: this.getSortedRooms(client),
        }),
      );
    }, this.authTimeoutMs);
    client.initialAuthTimer.unref();

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (rawData: RawData, isBinary: boolean) => {
      void this.handleMessage(client, rawData, isBinary);
    });

    ws.on('close', () => {
      this.cleanupClient(client);
    });

    ws.on('error', (err: Error) => {
      this.logger?.debug({ err, event: 'ws_socket_error', socketId: client.id });
      this.cleanupClient(client);
    });
  }

  private async handleMessage(
    client: ClientState,
    rawData: RawData,
    isBinary: boolean,
  ): Promise<void> {
    if (client.closed || this.closing) {
      return;
    }

    client.isAlive = true;

    if (isBinary) {
      client.ws.close(WS_CLOSE_CODES.UNSUPPORTED_DATA, 'Binary frames are not supported');
      return;
    }

    const rateResult = client.rateLimiter.consume();
    if (!rateResult.allowed) {
      client.rateLimitViolations += 1;
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('system.error', {
          code: 'RATE_LIMITED',
          message: 'Too many WebSocket control messages. Slow down.',
          retryAfterMs: rateResult.retryAfterMs,
        }),
      );
      if (client.rateLimitViolations >= this.rateLimitCloseAfterViolations) {
        client.ws.close(WS_CLOSE_CODES.POLICY_VIOLATION, 'WebSocket control rate limit exceeded');
      }
      return;
    }

    const text = rawDataToUtf8(rawData);
    const parsed = parseClientWsMessage(text);
    if (!parsed.ok) {
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('system.error', {
          code: parsed.code,
          message: parsed.message,
        }),
      );
      return;
    }

    const msg = parsed.message;
    if (msg.type === 'ping') {
      this.sendEnvelopeToClient(client, createRealtimeEnvelope('system.pong', {}));
      return;
    }

    if (msg.type === 'unauth') {
      this.clearInitialAuthTimer(client);
      client.authEpoch += 1;
      this.revokeElevatedRooms(client);
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('auth.revoked', {
          rooms: this.getSortedRooms(client),
        }),
      );
      return;
    }

    await this.handleAuth(client, msg.token);
  }

  private isAuthStillCurrent(client: ClientState, epoch: number): boolean {
    return !client.closed && !this.closing && client.authEpoch === epoch;
  }

  private async handleAuth(client: ClientState, token: string): Promise<void> {
    this.clearInitialAuthTimer(client);
    this.clearTokenExpiryTimer(client);
    client.hasAttemptedAuth = true;

    const epoch = ++client.authEpoch;

    try {
      const payload = await this.verifyAccessToken(token);
      if (!this.isAuthStillCurrent(client, epoch)) {
        return;
      }

      const activeUser = await this.findActiveUserById(payload.sub);
      if (!this.isAuthStillCurrent(client, epoch)) {
        return;
      }

      if (!activeUser) {
        throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
      }

      this.revokeElevatedRooms(client);
      this.joinRoom(client, userRoom(activeUser.id));
      if (activeUser.role === 'staff' || activeUser.role === 'admin') {
        this.joinRoom(client, ADMIN_KDS_ROOM);
      }

      const expiresAtMs = payload.exp * 1000;
      client.user = activeUser;
      client.tokenExpiresAtMs = expiresAtMs;
      this.scheduleTokenExpiry(client, epoch, expiresAtMs);

      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('auth.ok', {
          userId: activeUser.id,
          role: activeUser.role,
          rooms: this.getSortedRooms(client),
          expiresAt: new Date(expiresAtMs).toISOString(),
        }),
      );
    } catch (err: unknown) {
      if (!this.isAuthStillCurrent(client, epoch)) {
        return;
      }

      this.revokeElevatedRooms(client);
      const code = err instanceof AppError ? err.code : 'INVALID_TOKEN';
      const message = err instanceof AppError ? err.message : 'Invalid access token.';
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('auth.error', {
          code,
          message,
          rooms: this.getSortedRooms(client),
        }),
      );
    }
  }

  private scheduleTokenExpiry(client: ClientState, epoch: number, expiresAtMs: number): void {
    this.clearTokenExpiryTimer(client);
    const remainingMs = Math.max(0, expiresAtMs - Date.now());
    const delayMs = Math.min(MAX_TIMER_DELAY_MS, remainingMs);

    client.tokenExpiryTimer = setTimeout(() => {
      client.tokenExpiryTimer = null;
      if (client.closed || this.closing || client.authEpoch !== epoch) {
        return;
      }

      if (Date.now() < expiresAtMs) {
        this.scheduleTokenExpiry(client, epoch, expiresAtMs);
        return;
      }

      client.authEpoch += 1;
      this.revokeElevatedRooms(client);
      this.sendEnvelopeToClient(
        client,
        createRealtimeEnvelope('auth.expired', {
          code: 'TOKEN_EXPIRED',
          message: 'Access token expired; elevated room subscriptions revoked.',
          rooms: this.getSortedRooms(client),
        }),
      );
    }, delayMs);
    client.tokenExpiryTimer.unref();
  }

  private joinRoom(client: ClientState, room: RoomName): void {
    client.rooms.add(room);
    let members = this.rooms.get(room);
    if (!members) {
      members = new Set();
      this.rooms.set(room, members);
    }
    members.add(client);
  }

  private leaveRoom(client: ClientState, room: RoomName): void {
    client.rooms.delete(room);
    const members = this.rooms.get(room);
    if (!members) {
      return;
    }
    members.delete(client);
    if (members.size === 0) {
      this.rooms.delete(room);
    }
  }

  private revokeElevatedRooms(client: ClientState): void {
    this.clearTokenExpiryTimer(client);
    client.user = null;
    client.tokenExpiresAtMs = null;

    for (const room of [...client.rooms]) {
      if (room !== PUBLIC_CATALOG_ROOM) {
        this.leaveRoom(client, room);
      }
    }
  }

  private getSortedRooms(client: ClientState): RoomName[] {
    return [...client.rooms].sort();
  }

  private clearInitialAuthTimer(client: ClientState): void {
    if (client.initialAuthTimer) {
      clearTimeout(client.initialAuthTimer);
      client.initialAuthTimer = null;
    }
  }

  private clearTokenExpiryTimer(client: ClientState): void {
    if (client.tokenExpiryTimer) {
      clearTimeout(client.tokenExpiryTimer);
      client.tokenExpiryTimer = null;
    }
  }

  private cleanupClient(client: ClientState): void {
    if (client.closed) {
      return;
    }
    client.closed = true;
    this.clearInitialAuthTimer(client);
    this.clearTokenExpiryTimer(client);
    this.clients.delete(client.id);
    for (const room of [...client.rooms]) {
      this.leaveRoom(client, room);
    }
    client.user = null;
    client.tokenExpiresAtMs = null;
  }

  private broadcastToRoom(room: RoomName, envelope: RealtimeEnvelope): void {
    if (this.closing) {
      return;
    }
    const members = this.rooms.get(room);
    if (!members || members.size === 0) {
      return;
    }

    const serialized = JSON.stringify(envelope);
    for (const client of [...members]) {
      this.sendSerializedToClient(client, serialized);
    }
  }

  private sendEnvelopeToClient(client: ClientState, envelope: RealtimeEnvelope): boolean {
    return this.sendSerializedToClient(client, JSON.stringify(envelope));
  }

  private sendSerializedToClient(client: ClientState, serialized: string): boolean {
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    if (client.ws.bufferedAmount > this.maxBufferedAmountBytes) {
      this.logger?.warn({
        event: 'ws_backpressure_terminate',
        socketId: client.id,
        userId: client.user?.id ?? null,
        bufferedAmount: client.ws.bufferedAmount,
        maxBufferedAmountBytes: this.maxBufferedAmountBytes,
      });
      this.cleanupClient(client);
      client.ws.terminate();
      return false;
    }

    client.ws.send(serialized, (err) => {
      if (err) {
        this.logger?.debug({ err, event: 'ws_send_failed', socketId: client.id });
        this.cleanupClient(client);
      }
    });
    return true;
  }

  private runHeartbeatSweep(): void {
    if (this.closing) {
      return;
    }
    for (const client of [...this.clients.values()]) {
      if (client.closed) {
        continue;
      }
      if (!client.isAlive) {
        this.logger?.debug({
          event: 'ws_heartbeat_timeout',
          socketId: client.id,
          userId: client.user?.id ?? null,
        });
        this.cleanupClient(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }

  close(): Promise<void> {
    if (this.closePromise) {
      return this.closePromise;
    }
    this.closePromise = this.performClose();
    return this.closePromise;
  }

  private async performClose(): Promise<void> {
    this.closing = true;
    this.brokerUnsubscribe();
    clearInterval(this.heartbeatTimer);
    this.server.off('upgrade', this.boundUpgradeHandler);

    const remainingSockets = new Set<WebSocket>();
    const trackAndClose = (ws: WebSocket) => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        remainingSockets.add(ws);
        try {
          ws.close(WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
        } catch {
          remainingSockets.delete(ws);
          ws.terminate();
        }
      }
    };

    for (const client of [...this.clients.values()]) {
      const { ws } = client;
      this.cleanupClient(client);
      trackAndClose(ws);
    }

    for (const ws of this.wss.clients) {
      if (!remainingSockets.has(ws)) {
        trackAndClose(ws);
      }
    }

    if (remainingSockets.size > 0) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(drainTimer);
          resolve();
        };

        const drainTimer = setTimeout(() => {
          for (const ws of remainingSockets) {
            ws.terminate();
          }
          finish();
        }, this.drainTimeoutMs);
        drainTimer.unref();

        for (const ws of remainingSockets) {
          ws.once('close', () => {
            remainingSockets.delete(ws);
            if (remainingSockets.size === 0) {
              finish();
            }
          });
        }
      });
    }

    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        resolve();
      });
    });
  }
}
