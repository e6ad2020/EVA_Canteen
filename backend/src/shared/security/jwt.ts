import crypto from 'node:crypto';
import { errors as joseErrors, jwtVerify, SignJWT, type JWTPayload } from 'jose';

import { USER_ROLES, type UserRole } from '../../modules/auth/auth.types.js';
import { UnauthorizedError } from '../errors/app-error.js';

export const JWT_ISSUER = 'eva-canteen-api';
export const JWT_AUDIENCE = 'eva-canteen-client';
export const JWT_ALGORITHM = 'HS256';

const DURATION_PATTERN = /^(\d+)([smhd]?)$/;
const UNIT_MULTIPLIER_SECONDS: Record<string, number> = {
  '': 1,
  s: 1,
  m: 60,
  h: 3_600,
  d: 86_400,
};

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  jti: string;
  exp: number;
}

export interface TokenServiceOptions {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: string;
  refreshTtlDays: number;
}

export function parseDurationToSeconds(ttl: string): number {
  const trimmed = ttl.trim();
  const match = DURATION_PATTERN.exec(trimmed);
  if (!match?.[1]) {
    throw new RangeError(`Invalid duration string: "${ttl}". Expected e.g. 15m, 900s, 1h, or 900.`);
  }

  const numericValue = Number(match[1]);
  const unit = match[2] ?? '';
  const multiplier = UNIT_MULTIPLIER_SECONDS[unit];

  if (!Number.isSafeInteger(numericValue) || numericValue <= 0 || multiplier === undefined) {
    throw new RangeError(`Duration must be a positive integer: "${ttl}".`);
  }

  const totalSeconds = numericValue * multiplier;
  if (!Number.isSafeInteger(totalSeconds) || totalSeconds <= 0) {
    throw new RangeError(`Duration exceeds safe integer range: "${ttl}".`);
  }

  return totalSeconds;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

export class TokenService {
  private readonly accessKey: Uint8Array;
  private readonly refreshSecret: string;
  private readonly accessTtlSec: number;
  private readonly refreshTtlMsValue: number;

  constructor(options: TokenServiceOptions) {
    if (options.accessSecret.length < 32) {
      throw new RangeError('accessSecret must be at least 32 characters.');
    }
    if (options.refreshSecret.length < 32) {
      throw new RangeError('refreshSecret must be at least 32 characters.');
    }
    if (!Number.isInteger(options.refreshTtlDays) || options.refreshTtlDays <= 0) {
      throw new RangeError('refreshTtlDays must be a positive integer.');
    }

    this.accessKey = new TextEncoder().encode(options.accessSecret);
    this.refreshSecret = options.refreshSecret;
    this.accessTtlSec = parseDurationToSeconds(options.accessTtl);
    this.refreshTtlMsValue = options.refreshTtlDays * 86_400_000;
  }

  get accessTtlSeconds(): number {
    return this.accessTtlSec;
  }

  get refreshTtlMs(): number {
    return this.refreshTtlMsValue;
  }

  async signAccessToken(user: {
    id: string;
    email: string;
    role: UserRole;
  }): Promise<{ token: string; expiresIn: number }> {
    const issuedAtSec = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      email: user.email,
      role: user.role,
      typ: 'access',
    })
      .setProtectedHeader({ alg: JWT_ALGORITHM, typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setJti(crypto.randomUUID())
      .setIssuedAt(issuedAtSec)
      .setExpirationTime(issuedAtSec + this.accessTtlSec)
      .sign(this.accessKey);

    return {
      token,
      expiresIn: this.accessTtlSec,
    };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(token, this.accessKey, {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      payload = verified.payload;
    } catch (err) {
      if (err instanceof joseErrors.JWTExpired) {
        throw new UnauthorizedError('Access token has expired.', 'TOKEN_EXPIRED');
      }
      throw new UnauthorizedError('Invalid access token.', 'INVALID_TOKEN');
    }

    const { sub, jti, email, role, typ, exp } = payload;
    if (
      typ !== 'access' ||
      typeof sub !== 'string' ||
      sub.length === 0 ||
      typeof jti !== 'string' ||
      jti.length === 0 ||
      typeof email !== 'string' ||
      email.length === 0 ||
      !isUserRole(role) ||
      typeof exp !== 'number' ||
      !Number.isFinite(exp)
    ) {
      throw new UnauthorizedError('Invalid access token.', 'INVALID_TOKEN');
    }

    return {
      sub,
      email,
      role,
      jti,
      exp,
    };
  }

  generateRefreshToken(): { rawToken: string; tokenHash: string } {
    const rawToken = `rt_${crypto.randomBytes(48).toString('base64url')}`;
    return {
      rawToken,
      tokenHash: this.hashRefreshToken(rawToken),
    };
  }

  hashRefreshToken(rawToken: string): string {
    return crypto.createHmac('sha256', this.refreshSecret).update(rawToken).digest('hex');
  }

  computeRefreshExpiresAt(now = new Date()): Date {
    return new Date(now.getTime() + this.refreshTtlMsValue);
  }
}
