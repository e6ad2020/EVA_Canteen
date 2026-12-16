import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import { idempotencyKeys } from '../../infra/db/schema/index.js';
import { BadRequestError, ConflictError } from '../errors/app-error.js';

export type DbTransaction = Parameters<Parameters<DbClient['transaction']>[0]>[0];

const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function requireIdempotencyKey(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Idempotency-Key header is required.', 'MISSING_IDEMPOTENCY_KEY');
  }
  const trimmed = raw.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new BadRequestError(
      'Idempotency-Key header must be 8-128 characters matching [A-Za-z0-9._:-].',
      'INVALID_IDEMPOTENCY_KEY',
    );
  }
  return trimmed;
}

function sortCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : sortCanonicalValue(item)));
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));

    const sorted: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      sorted[key] = sortCanonicalValue(entryValue);
    }
    return sorted;
  }
  return value;
}

export function computeRequestHash(payload: unknown): string {
  const canonicalJson = JSON.stringify(sortCanonicalValue(payload));
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}

export interface ExecuteIdempotentParams {
  scope: string;
  actorKey: string;
  idempotencyKey: string;
  requestPayload: unknown;
  ttlMs?: number;
}

export interface IdempotentWorkResult<T> {
  statusCode: number;
  body: T;
  afterCommit?: () => void | Promise<void>;
}

export interface ExecuteIdempotentResponse<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

export async function executeIdempotent<T>(
  db: DbClient,
  params: ExecuteIdempotentParams,
  work: (tx: DbTransaction) => Promise<IdempotentWorkResult<T>>,
): Promise<ExecuteIdempotentResponse<T>> {
  const requestHash = computeRequestHash(params.requestPayload);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (params.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS));

  const tryClaim = async (): Promise<string | null> => {
    const inserted = await db
      .insert(idempotencyKeys)
      .values({
        scope: params.scope,
        actorKey: params.actorKey,
        idempotencyKey: params.idempotencyKey,
        requestHash,
        status: 'in_progress',
        expiresAt,
      })
      .onConflictDoNothing({
        target: [idempotencyKeys.scope, idempotencyKeys.actorKey, idempotencyKeys.idempotencyKey],
      })
      .returning({ id: idempotencyKeys.id });

    return inserted[0]?.id ?? null;
  };

  let claimId = await tryClaim();

  if (!claimId) {
    const existingRows = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.scope, params.scope),
          eq(idempotencyKeys.actorKey, params.actorKey),
          eq(idempotencyKeys.idempotencyKey, params.idempotencyKey),
        ),
      )
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      claimId = await tryClaim();
    } else if (existing.expiresAt <= now) {
      await db.delete(idempotencyKeys).where(eq(idempotencyKeys.id, existing.id));
      claimId = await tryClaim();
    } else if (existing.requestHash !== requestHash) {
      throw new ConflictError(
        'Idempotency-Key was already used with a different request payload.',
        'IDEMPOTENCY_KEY_CONFLICT',
      );
    } else if (existing.status === 'in_progress') {
      throw new ConflictError(
        'A request with this Idempotency-Key is currently in progress.',
        'IDEMPOTENCY_IN_PROGRESS',
      );
    } else {
      return {
        statusCode: existing.responseStatus ?? 200,
        body: existing.responseBody as T,
        replayed: true,
      };
    }

    if (!claimId) {
      throw new ConflictError(
        'A request with this Idempotency-Key is currently in progress.',
        'IDEMPOTENCY_IN_PROGRESS',
      );
    }
  }

  let txResult: IdempotentWorkResult<T>;
  try {
    txResult = await db.transaction(async (tx) => {
      const workResult = await work(tx);
      await tx
        .update(idempotencyKeys)
        .set({
          status: 'completed',
          responseStatus: workResult.statusCode,
          responseBody: workResult.body,
        })
        .where(eq(idempotencyKeys.id, claimId));

      return workResult;
    });
  } catch (err) {
    await db
      .delete(idempotencyKeys)
      .where(and(eq(idempotencyKeys.id, claimId), eq(idempotencyKeys.status, 'in_progress')))
      .catch(() => undefined);
    throw err;
  }

  if (txResult.afterCommit) {
    try {
      await txResult.afterCommit();
    } catch {
      // Best-effort post-commit notification/cleanup must not fail an already-committed write.
    }
  }

  return {
    statusCode: txResult.statusCode,
    body: txResult.body,
    replayed: false,
  };
}
