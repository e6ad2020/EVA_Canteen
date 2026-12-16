import crypto from 'node:crypto';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';

import type { DbClient } from '../../infra/db/client.js';
import { auditLogs, refreshTokens, users } from '../../infra/db/schema/index.js';
import {
  ConflictError,
  ForbiddenError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';
import type {
  AuthRepository,
  AuthUserRecord,
  CreateRefreshTokenInput,
  CreateStudentUserInput,
  RefreshRotationOutcome,
  RevokeFamilyResult,
  RotateRefreshTokenInput,
  UpdateUserProfileAndPasswordInput,
  UpdateUserProfileAndPasswordResult,
} from './auth.types.js';

function toUserRecord(row: typeof users.$inferSelect): AuthUserRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    role: row.role,
    profilePic: row.profilePic,
    balanceMinor: row.balanceMinor,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function extractPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  if ('code' in err && typeof err.code === 'string') {
    return err.code;
  }
  if ('cause' in err) {
    return extractPgErrorCode(err.cause);
  }
  return undefined;
}

export class DrizzleAuthRepository implements AuthRepository {
  constructor(private readonly db: DbClient) {}

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const rows = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return rows[0] ? toUserRecord(rows[0]) : null;
  }

  async findUserById(id: string): Promise<AuthUserRecord | null> {
    const rows = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ? toUserRecord(rows[0]) : null;
  }

  async createStudentUser(input: CreateStudentUserInput): Promise<AuthUserRecord> {
    try {
      const inserted = await this.db
        .insert(users)
        .values({
          email: input.email,
          passwordHash: input.passwordHash,
          role: 'student',
          profilePic: input.profilePic,
          balanceMinor: 0,
          isActive: true,
        })
        .returning();

      const created = inserted[0];
      if (!created) {
        throw new Error('Failed to create user record.');
      }
      return toUserRecord(created);
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new ConflictError(
          'An account with this email already exists.',
          'EMAIL_ALREADY_EXISTS',
        );
      }
      throw err;
    }
  }

  async createRefreshToken(input: CreateRefreshTokenInput): Promise<void> {
    await this.db.insert(refreshTokens).values({
      userId: input.userId,
      familyId: input.familyId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      userAgent: input.userAgent ?? null,
      ipAddress: input.ipAddress ?? null,
    });
  }

  async rotateRefreshToken(input: RotateRefreshTokenInput): Promise<RefreshRotationOutcome> {
    return this.db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, input.currentTokenHash))
        .for('update');

      const existing = existingRows[0];
      if (!existing) {
        return { status: 'not_found' };
      }

      if (existing.revokedAt !== null || existing.replacedByTokenId !== null) {
        const revokedRows = await tx
          .update(refreshTokens)
          .set({ revokedAt: input.now })
          .where(
            and(eq(refreshTokens.familyId, existing.familyId), isNull(refreshTokens.revokedAt)),
          )
          .returning({ id: refreshTokens.id });

        await tx.insert(auditLogs).values({
          actorUserId: existing.userId,
          action: 'auth.refresh_token_reuse_detected',
          entityType: 'refresh_token_family',
          entityId: existing.familyId,
          metadata: {
            tokenId: existing.id,
            revokedCount: revokedRows.length,
          },
          ipAddress: input.ipAddress ?? null,
          requestId: input.requestId ?? null,
        });

        return {
          status: 'reuse_detected',
          userId: existing.userId,
          familyId: existing.familyId,
          revokedCount: revokedRows.length,
        };
      }

      if (existing.expiresAt <= input.now) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: input.now })
          .where(eq(refreshTokens.id, existing.id));

        return {
          status: 'expired',
          userId: existing.userId,
          familyId: existing.familyId,
        };
      }

      const userRows = await tx.select().from(users).where(eq(users.id, existing.userId)).limit(1);

      const user = userRows[0];
      if (!user || !user.isActive) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: input.now })
          .where(
            and(eq(refreshTokens.familyId, existing.familyId), isNull(refreshTokens.revokedAt)),
          );

        return {
          status: 'user_disabled',
          userId: existing.userId,
          familyId: existing.familyId,
        };
      }

      const nextTokenId = crypto.randomUUID();
      await tx.insert(refreshTokens).values({
        id: nextTokenId,
        userId: user.id,
        familyId: existing.familyId,
        tokenHash: input.nextTokenHash,
        expiresAt: input.nextExpiresAt,
        userAgent: input.userAgent ?? null,
        ipAddress: input.ipAddress ?? null,
      });

      await tx
        .update(refreshTokens)
        .set({
          revokedAt: input.now,
          replacedByTokenId: nextTokenId,
        })
        .where(eq(refreshTokens.id, existing.id));

      return {
        status: 'rotated',
        user: toUserRecord(user),
        familyId: existing.familyId,
      };
    });
  }

  async revokeFamilyByTokenHash(
    tokenHash: string,
    expectedUserId?: string,
  ): Promise<RevokeFamilyResult> {
    const rows = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    const tokenRow = rows[0];
    if (!tokenRow) {
      return { found: false, revokedCount: 0 };
    }

    if (expectedUserId !== undefined && tokenRow.userId !== expectedUserId) {
      throw new ForbiddenError('Cannot revoke another user session.', 'FORBIDDEN');
    }

    const revoked = await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, tokenRow.familyId), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });

    return {
      found: true,
      userId: tokenRow.userId,
      familyId: tokenRow.familyId,
      revokedCount: revoked.length,
    };
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<number> {
    const revoked = await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });

    return revoked.length;
  }

  async updateUserProfileAndPassword(
    input: UpdateUserProfileAndPasswordInput,
  ): Promise<UpdateUserProfileAndPasswordResult> {
    return this.db.transaction(async (tx) => {
      const updates: {
        profilePic?: string;
        passwordHash?: string;
        updatedAt: Date;
      } = {
        updatedAt: input.now,
      };

      if (input.profilePic !== undefined) {
        updates.profilePic = input.profilePic;
      }
      if (input.passwordHash !== undefined) {
        updates.passwordHash = input.passwordHash;
      }

      const updatedRows = await tx
        .update(users)
        .set(updates)
        .where(eq(users.id, input.userId))
        .returning();

      const updatedUser = updatedRows[0];
      if (!updatedUser) {
        return { user: null, revokedSessionsCount: 0 };
      }

      let revokedSessionsCount = 0;
      if (input.passwordHash !== undefined) {
        let keepFamilyId: string | undefined;
        if (input.keepTokenHash) {
          const keepRows = await tx
            .select({ familyId: refreshTokens.familyId })
            .from(refreshTokens)
            .where(
              and(
                eq(refreshTokens.tokenHash, input.keepTokenHash),
                eq(refreshTokens.userId, input.userId),
                isNull(refreshTokens.revokedAt),
                gt(refreshTokens.expiresAt, input.now),
              ),
            )
            .limit(1);
          keepFamilyId = keepRows[0]?.familyId;
        }

        const revokeCondition = keepFamilyId
          ? and(
              eq(refreshTokens.userId, input.userId),
              isNull(refreshTokens.revokedAt),
              ne(refreshTokens.familyId, keepFamilyId),
            )
          : and(eq(refreshTokens.userId, input.userId), isNull(refreshTokens.revokedAt));

        const revokedRows = await tx
          .update(refreshTokens)
          .set({ revokedAt: input.now })
          .where(revokeCondition)
          .returning({ id: refreshTokens.id });

        revokedSessionsCount = revokedRows.length;
      }

      return {
        user: toUserRecord(updatedUser),
        revokedSessionsCount,
      };
    });
  }
}

export class UnavailableAuthRepository implements AuthRepository {
  findUserByEmail(): Promise<AuthUserRecord | null> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  findUserById(): Promise<AuthUserRecord | null> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  createStudentUser(): Promise<AuthUserRecord> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  createRefreshToken(): Promise<void> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  rotateRefreshToken(): Promise<RefreshRotationOutcome> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  revokeFamilyByTokenHash(): Promise<RevokeFamilyResult> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  revokeAllUserRefreshTokens(): Promise<number> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }

  updateUserProfileAndPassword(): Promise<UpdateUserProfileAndPasswordResult> {
    return Promise.reject(
      new ServiceUnavailableError('Database is not configured.', 'DATABASE_NOT_CONFIGURED'),
    );
  }
}
