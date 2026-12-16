import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

const validTestEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'test-access-secret-with-more-than-32-chars',
  JWT_REFRESH_SECRET: 'test-refresh-secret-with-more-than-32-chars',
};

describe('parseEnv', () => {
  it('parses valid test environment defaults cleanly', () => {
    const env = parseEnv(validTestEnv);

    expect(env.NODE_ENV).toBe('test');
    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe('0.0.0.0');
    expect(env.LOG_LEVEL).toBe('silent');
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.ENABLE_SWAGGER).toBe(true);
    expect(env.CANTEEN_TIMEZONE).toBe('Africa/Cairo');
    expect(env.MEDIA_STORAGE_DRIVER).toBe('local');
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'http://localhost:8080']);
  });

  it('correctly parses string boolean flags without coercing "false" to true', () => {
    const env = parseEnv({
      ...validTestEnv,
      TRUST_PROXY: 'false',
      ENABLE_SWAGGER: '0',
    });

    expect(env.TRUST_PROXY).toBe(false);
    expect(env.ENABLE_SWAGGER).toBe(false);

    const enabledEnv = parseEnv({
      ...validTestEnv,
      TRUST_PROXY: '1',
      ENABLE_SWAGGER: 'true',
    });

    expect(enabledEnv.TRUST_PROXY).toBe(true);
    expect(enabledEnv.ENABLE_SWAGGER).toBe(true);
  });

  it('rejects invalid boolean flag strings', () => {
    expect(() =>
      parseEnv({
        ...validTestEnv,
        TRUST_PROXY: 'maybe',
      }),
    ).toThrow(/TRUST_PROXY/);
  });

  it('rejects missing DATABASE_URL outside test mode', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: 'dev-access-secret-with-more-than-32-chars',
        JWT_REFRESH_SECRET: 'dev-refresh-secret-with-more-than-32-chars',
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects identical or placeholder JWT secrets in production', () => {
    const prodBase: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/eva',
      JWT_ACCESS_SECRET: 'super-secure-random-access-secret-value-123456',
      JWT_REFRESH_SECRET: 'super-secure-random-refresh-secret-value-789012',
    };

    const validProd = parseEnv(prodBase);
    expect(validProd.TRUST_PROXY).toBe(true);
    expect(validProd.ENABLE_SWAGGER).toBe(false);

    expect(() =>
      parseEnv({
        ...prodBase,
        JWT_REFRESH_SECRET: prodBase.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/JWT_REFRESH_SECRET/);

    expect(() =>
      parseEnv({
        ...prodBase,
        JWT_ACCESS_SECRET: 'change-me-local-dev-access-secret-at-least-32-chars',
      }),
    ).toThrow(/placeholder/);
  });

  it('requires Supabase configuration when MEDIA_STORAGE_DRIVER=supabase', () => {
    expect(() =>
      parseEnv({
        ...validTestEnv,
        MEDIA_STORAGE_DRIVER: 'supabase',
      }),
    ).toThrow(/SUPABASE_URL/);

    const validSupabase = parseEnv({
      ...validTestEnv,
      MEDIA_STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-secret',
      SUPABASE_STORAGE_BUCKET: 'product-images',
    });

    expect(validSupabase.MEDIA_STORAGE_DRIVER).toBe('supabase');
    expect(validSupabase.SUPABASE_STORAGE_BUCKET).toBe('product-images');
  });

  it('rejects invalid IANA timezones', () => {
    expect(() =>
      parseEnv({
        ...validTestEnv,
        CANTEEN_TIMEZONE: 'Mars/Olympus_Mons',
      }),
    ).toThrow(/CANTEEN_TIMEZONE/);
  });

  it('validates optional DIRECT_URL as a PostgreSQL URL', () => {
    const withDirectUrl = parseEnv({
      ...validTestEnv,
      DIRECT_URL: 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres',
    });

    expect(withDirectUrl.DIRECT_URL).toBe(
      'postgresql://postgres:secret@db.example.supabase.co:5432/postgres',
    );

    expect(() =>
      parseEnv({
        ...validTestEnv,
        DIRECT_URL: 'https://not-postgres.example.com',
      }),
    ).toThrow(/DIRECT_URL/);
  });

  it('defaults DATABASE_SSL to auto and rejects unsupported SSL modes', () => {
    const defaulted = parseEnv(validTestEnv);
    expect(defaulted.DATABASE_SSL).toBe('auto');

    for (const sslMode of ['disable', 'require', 'verify-full'] as const) {
      expect(
        parseEnv({
          ...validTestEnv,
          DATABASE_SSL: sslMode,
        }).DATABASE_SSL,
      ).toBe(sslMode);
    }

    expect(() =>
      parseEnv({
        ...validTestEnv,
        DATABASE_SSL: 'prefer',
      }),
    ).toThrow(/DATABASE_SSL/);
  });

  it('validates JWT_ACCESS_TTL as a positive duration string', () => {
    expect(parseEnv(validTestEnv).JWT_ACCESS_TTL).toBe('15m');
    expect(parseEnv({ ...validTestEnv, JWT_ACCESS_TTL: '900' }).JWT_ACCESS_TTL).toBe('900');
    expect(parseEnv({ ...validTestEnv, JWT_ACCESS_TTL: '1h' }).JWT_ACCESS_TTL).toBe('1h');

    for (const badTtl of ['forever', '0m', '0', '-5m']) {
      expect(() =>
        parseEnv({
          ...validTestEnv,
          JWT_ACCESS_TTL: badTtl,
        }),
      ).toThrow(/JWT_ACCESS_TTL/);
    }
  });

  it('supports optional FIREBASE_SERVICE_ACCOUNT_JSON and normalizes empty strings to undefined', () => {
    const withRawJson = parseEnv({
      ...validTestEnv,
      FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"demo"}',
      FIREBASE_SERVICE_ACCOUNT_B64: '   ',
    });

    expect(withRawJson.FIREBASE_SERVICE_ACCOUNT_JSON).toBe('{"project_id":"demo"}');
    expect(withRawJson.FIREBASE_SERVICE_ACCOUNT_B64).toBeUndefined();

    const withEmptyJson = parseEnv({
      ...validTestEnv,
      FIREBASE_SERVICE_ACCOUNT_JSON: '',
    });
    expect(withEmptyJson.FIREBASE_SERVICE_ACCOUNT_JSON).toBeUndefined();
  });
});
