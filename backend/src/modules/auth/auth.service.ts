import crypto from 'node:crypto';

import type { AuditLogger } from '../../infra/db/audit-logger.js';
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import type { AuthenticatedUser } from '../../shared/http/fastify.d.js';
import type { TokenService } from '../../shared/security/jwt.js';
import { hashScryptPassword, verifyScryptPassword } from '../../shared/security/password.js';
import type {
  LoginBody,
  LogoutBody,
  RefreshBody,
  RegisterBody,
  UpdateMeBody,
} from './auth.schemas.js';
import {
  toAuthUserDto,
  type AuthRepository,
  type AuthTokensDto,
  type AuthUserDto,
  type RequestContext,
} from './auth.types.js';

let dummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashScryptPassword('eva-canteen-constant-time-dummy-secret');
  }
  return dummyPasswordHashPromise;
}

export interface AuthServiceDeps {
  authRepository: AuthRepository;
  tokenService: TokenService;
  auditLogger: AuditLogger;
}

export class AuthService {
  private readonly repo: AuthRepository;
  private readonly tokens: TokenService;
  private readonly audit: AuditLogger;

  constructor(deps: AuthServiceDeps) {
    this.repo = deps.authRepository;
    this.tokens = deps.tokenService;
    this.audit = deps.auditLogger;
  }

  private async issueSessionTokens(
    user: { id: string; email: string; role: AuthUserDto['role'] },
    ctx: RequestContext,
  ): Promise<AuthTokensDto> {
    const familyId = crypto.randomUUID();
    const { rawToken, tokenHash } = this.tokens.generateRefreshToken();
    const expiresAt = this.tokens.computeRefreshExpiresAt();

    await this.repo.createRefreshToken({
      userId: user.id,
      familyId,
      tokenHash,
      expiresAt,
      userAgent: ctx.userAgent ?? null,
      ipAddress: ctx.ipAddress ?? null,
    });

    const access = await this.tokens.signAccessToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      accessToken: access.token,
      refreshToken: rawToken,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
    };
  }

  async register(
    input: RegisterBody,
    ctx: RequestContext,
  ): Promise<{ user: AuthUserDto; tokens: AuthTokensDto }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashScryptPassword(input.password);
    const createdUser = await this.repo.createStudentUser({
      email,
      passwordHash,
      profilePic: input.profilePic,
    });

    const tokens = await this.issueSessionTokens(createdUser, ctx);

    await this.audit.record({
      actorUserId: createdUser.id,
      action: 'auth.register',
      entityType: 'user',
      entityId: createdUser.id,
      metadata: { role: createdUser.role },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    return {
      user: toAuthUserDto(createdUser),
      tokens,
    };
  }

  async login(
    input: LoginBody,
    ctx: RequestContext,
  ): Promise<{ user: AuthUserDto; tokens: AuthTokensDto }> {
    const email = input.email.trim().toLowerCase();
    const user = await this.repo.findUserByEmail(email);

    if (!user) {
      await verifyScryptPassword(input.password, await getDummyPasswordHash());
      throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const passwordValid = await verifyScryptPassword(input.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    if (!user.isActive) {
      throw new ForbiddenError('This account has been disabled.', 'ACCOUNT_DISABLED');
    }

    const tokens = await this.issueSessionTokens(user, ctx);

    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      metadata: { role: user.role },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    return {
      user: toAuthUserDto(user),
      tokens,
    };
  }

  async refresh(
    input: RefreshBody,
    ctx: RequestContext,
  ): Promise<{ user: AuthUserDto; tokens: AuthTokensDto }> {
    const currentTokenHash = this.tokens.hashRefreshToken(input.refreshToken);
    const nextRefresh = this.tokens.generateRefreshToken();
    const now = new Date();
    const nextExpiresAt = this.tokens.computeRefreshExpiresAt(now);

    const outcome = await this.repo.rotateRefreshToken({
      currentTokenHash,
      nextTokenHash: nextRefresh.tokenHash,
      nextExpiresAt,
      now,
      userAgent: ctx.userAgent ?? null,
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    switch (outcome.status) {
      case 'not_found':
        throw new UnauthorizedError('Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
      case 'reuse_detected':
        throw new UnauthorizedError(
          'Refresh token reuse detected. Session family has been revoked.',
          'REFRESH_TOKEN_REUSED',
        );
      case 'expired':
        throw new UnauthorizedError('Refresh token has expired.', 'REFRESH_TOKEN_EXPIRED');
      case 'user_disabled':
        throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
      case 'rotated': {
        const access = await this.tokens.signAccessToken({
          id: outcome.user.id,
          email: outcome.user.email,
          role: outcome.user.role,
        });

        return {
          user: toAuthUserDto(outcome.user),
          tokens: {
            accessToken: access.token,
            refreshToken: nextRefresh.rawToken,
            tokenType: 'Bearer',
            expiresIn: access.expiresIn,
          },
        };
      }
    }
  }

  async logout(
    input: LogoutBody,
    authUser: AuthenticatedUser | undefined,
    ctx: RequestContext,
  ): Promise<{ ok: true }> {
    if (input.allDevices) {
      if (!authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }

      const revokedCount = await this.repo.revokeAllUserRefreshTokens(authUser.id);
      await this.audit.record({
        actorUserId: authUser.id,
        action: 'auth.logout',
        entityType: 'user',
        entityId: authUser.id,
        metadata: { allDevices: true, revokedCount },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { ok: true };
    }

    if (input.refreshToken) {
      const tokenHash = this.tokens.hashRefreshToken(input.refreshToken);
      const result = await this.repo.revokeFamilyByTokenHash(tokenHash, authUser?.id);
      if (result.found) {
        await this.audit.record({
          actorUserId: result.userId ?? authUser?.id ?? null,
          action: 'auth.logout',
          entityType: 'refresh_token_family',
          entityId: result.familyId ?? null,
          metadata: { allDevices: false, revokedCount: result.revokedCount },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });
      }
      return { ok: true };
    }

    if (!authUser) {
      throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
    }

    throw new BadRequestError(
      'Provide refreshToken or set allDevices to true.',
      'LOGOUT_TARGET_REQUIRED',
    );
  }

  async getMe(userId: string): Promise<{ user: AuthUserDto }> {
    const user = await this.repo.findUserById(userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
    }
    return { user: toAuthUserDto(user) };
  }

  async updateMe(
    userId: string,
    input: UpdateMeBody,
    ctx: RequestContext,
  ): Promise<{ user: AuthUserDto; revokedSessionsCount: number }> {
    if (input.profilePic === undefined && input.newPassword === undefined) {
      throw new ValidationError('Provide profilePic or newPassword to update your profile.');
    }

    const existing = await this.repo.findUserById(userId);
    if (!existing || !existing.isActive) {
      throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
    }

    let nextPasswordHash: string | undefined;
    let keepTokenHash: string | undefined;

    if (input.newPassword !== undefined) {
      if (!input.currentPassword) {
        throw new ValidationError('currentPassword is required when setting newPassword.');
      }

      const validCurrent = await verifyScryptPassword(input.currentPassword, existing.passwordHash);
      if (!validCurrent) {
        throw new UnauthorizedError('Current password is incorrect.', 'INVALID_CREDENTIALS');
      }

      if (input.newPassword === input.currentPassword) {
        throw new ValidationError('New password must differ from the current password.');
      }

      nextPasswordHash = await hashScryptPassword(input.newPassword);
      if (input.currentRefreshToken) {
        keepTokenHash = this.tokens.hashRefreshToken(input.currentRefreshToken);
      }
    }

    const updated = await this.repo.updateUserProfileAndPassword({
      userId,
      profilePic: input.profilePic,
      passwordHash: nextPasswordHash,
      keepTokenHash,
      now: new Date(),
    });

    if (!updated.user) {
      throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
    }

    if (nextPasswordHash !== undefined) {
      await this.audit.record({
        actorUserId: userId,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: userId,
        metadata: {
          revokedSessionsCount: updated.revokedSessionsCount,
          keptCurrentFamily: Boolean(keepTokenHash),
        },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });
    }

    return {
      user: toAuthUserDto(updated.user),
      revokedSessionsCount: updated.revokedSessionsCount,
    };
  }
}
