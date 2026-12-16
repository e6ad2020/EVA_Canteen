import { decodeJwt, decodeProtectedHeader, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  parseDurationToSeconds,
  TokenService,
} from '../../src/shared/security/jwt.js';

const ACCESS_SECRET = 'unit-test-access-secret-with-more-than-32-chars';
const REFRESH_SECRET = 'unit-test-refresh-secret-with-more-than-32-chars';

describe('JWT and refresh token utilities', () => {
  it('parses duration strings and rejects invalid TTLs', () => {
    expect(parseDurationToSeconds('15m')).toBe(900);
    expect(parseDurationToSeconds('900s')).toBe(900);
    expect(parseDurationToSeconds('900')).toBe(900);
    expect(parseDurationToSeconds('1h')).toBe(3600);
    expect(parseDurationToSeconds('2d')).toBe(172_800);

    for (const invalid of ['', '0', '0m', '-10s', 'forever', '10w']) {
      expect(() => parseDurationToSeconds(invalid)).toThrow(RangeError);
    }
  });

  it('signs and verifies HS256 access tokens with pinned header, issuer, and audience', async () => {
    const tokenService = new TokenService({
      accessSecret: ACCESS_SECRET,
      refreshSecret: REFRESH_SECRET,
      accessTtl: '15m',
      refreshTtlDays: 30,
    });

    const signed = await tokenService.signAccessToken({
      id: 'user-123',
      email: 'student@eva.edu',
      role: 'student',
    });

    expect(signed.expiresIn).toBe(900);

    const header = decodeProtectedHeader(signed.token);
    expect(header.alg).toBe(JWT_ALGORITHM);
    expect(header.typ).toBe('JWT');

    const rawClaims = decodeJwt(signed.token);
    expect(rawClaims.iss).toBe(JWT_ISSUER);
    expect(rawClaims.aud).toBe(JWT_AUDIENCE);
    expect(rawClaims.typ).toBe('access');
    expect(typeof rawClaims.iat).toBe('number');
    expect(typeof rawClaims.exp).toBe('number');
    expect((rawClaims.exp ?? 0) - (rawClaims.iat ?? 0)).toBe(900);

    const verified = await tokenService.verifyAccessToken(signed.token);
    expect(verified.sub).toBe('user-123');
    expect(verified.email).toBe('student@eva.edu');
    expect(verified.role).toBe('student');
    expect(verified.jti.length).toBeGreaterThan(10);
    expect(verified.exp).toBe(rawClaims.exp);
    expect(Number.isInteger(verified.exp) && verified.exp > 0).toBe(true);
  });

  it('rejects expired, tampered, wrong-secret, alg=none, and mismatched-claim tokens', async () => {
    const tokenService = new TokenService({
      accessSecret: ACCESS_SECRET,
      refreshSecret: REFRESH_SECRET,
      accessTtl: '15m',
      refreshTtlDays: 30,
    });

    const key = new TextEncoder().encode(ACCESS_SECRET);
    const nowSec = Math.floor(Date.now() / 1000);

    const expiredToken = await new SignJWT({
      email: 'student@eva.edu',
      role: 'student',
      typ: 'access',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('user-123')
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setJti('expired-jti')
      .setIssuedAt(nowSec - 1200)
      .setExpirationTime(nowSec - 60)
      .sign(key);

    await expect(tokenService.verifyAccessToken(expiredToken)).rejects.toMatchObject({
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
    });

    const wrongSecretToken = await new SignJWT({
      email: 'student@eva.edu',
      role: 'student',
      typ: 'access',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('user-123')
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setJti('wrong-secret-jti')
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 900)
      .sign(new TextEncoder().encode('different-secret-key-at-least-32-characters-long'));

    await expect(tokenService.verifyAccessToken(wrongSecretToken)).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_TOKEN',
    });

    const signed = await tokenService.signAccessToken({
      id: 'user-123',
      email: 'student@eva.edu',
      role: 'student',
    });
    const [hdr, payloadB64, sig] = signed.token.split('.');
    const tamperedSig = `${hdr ?? ''}.${payloadB64 ?? ''}.${(sig ?? '').slice(0, -2)}AA`;
    await expect(tokenService.verifyAccessToken(tamperedSig)).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_TOKEN',
    });

    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
      'base64url',
    );
    const algNonePayload = Buffer.from(
      JSON.stringify({
        sub: 'user-123',
        email: 'admin@canteen.app',
        role: 'admin',
        typ: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        jti: 'none-jti',
        exp: nowSec + 900,
      }),
    ).toString('base64url');
    await expect(
      tokenService.verifyAccessToken(`${algNoneHeader}.${algNonePayload}.`),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_TOKEN',
    });

    const wrongIssuerToken = await new SignJWT({
      email: 'student@eva.edu',
      role: 'student',
      typ: 'access',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('user-123')
      .setIssuer('other-api')
      .setAudience(JWT_AUDIENCE)
      .setJti('bad-iss')
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 900)
      .sign(key);

    await expect(tokenService.verifyAccessToken(wrongIssuerToken)).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_TOKEN',
    });

    const wrongTypeToken = await new SignJWT({
      email: 'student@eva.edu',
      role: 'student',
      typ: 'refresh',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('user-123')
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setJti('wrong-typ')
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 900)
      .sign(key);

    await expect(tokenService.verifyAccessToken(wrongTypeToken)).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_TOKEN',
    });
  });

  it('generates high-entropy refresh tokens and hashes them deterministically with HMAC-SHA256', () => {
    const tokenService = new TokenService({
      accessSecret: ACCESS_SECRET,
      refreshSecret: REFRESH_SECRET,
      accessTtl: '15m',
      refreshTtlDays: 30,
    });

    const first = tokenService.generateRefreshToken();
    const second = tokenService.generateRefreshToken();

    expect(first.rawToken.startsWith('rt_')).toBe(true);
    expect(second.rawToken.startsWith('rt_')).toBe(true);
    expect(first.rawToken).not.toBe(second.rawToken);
    expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenService.hashRefreshToken(first.rawToken)).toBe(first.tokenHash);
    expect(tokenService.refreshTtlMs).toBe(30 * 86_400_000);
  });
});
