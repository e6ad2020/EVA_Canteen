import type { DbClient } from './client.js';
import { auditLogs } from './schema/index.js';

export interface AuditLogEntry {
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  requestId?: string | null;
}

export interface AuditLogger {
  record(entry: AuditLogEntry): Promise<void>;
}

export class DrizzleAuditLogger implements AuditLogger {
  constructor(private readonly db: DbClient) {}

  async record(entry: AuditLogEntry): Promise<void> {
    await this.db.insert(auditLogs).values({
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
      ipAddress: entry.ipAddress ?? null,
      requestId: entry.requestId ?? null,
    });
  }
}

export class NoopAuditLogger implements AuditLogger {
  record(_entry: AuditLogEntry): Promise<void> {
    return Promise.resolve();
  }
}
