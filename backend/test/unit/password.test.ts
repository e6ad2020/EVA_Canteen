import { describe, expect, it } from 'vitest';

import { resolveSslConfig } from '../../src/infra/db/pool.js';
import { hashScryptPassword, verifyScryptPassword } from '../../src/shared/security/password.js';

describe('scrypt password hashing', () => {
  it('hashes with $scrypt$32768$8$1 format, unique salts, and verifies matching passwords', async () => {
    const firstHash = await hashScryptPassword('StudentPass!2026');
    const secondHash = await hashScryptPassword('StudentPass!2026');

    expect(firstHash).toMatch(/^\$scrypt\$32768\$8\$1\$[^$]+\$[^$]+$/);
    expect(secondHash).toMatch(/^\$scrypt\$32768\$8\$1\$[^$]+\$[^$]+$/);
    expect(firstHash).not.toBe(secondHash);

    await expect(verifyScryptPassword('StudentPass!2026', firstHash)).resolves.toBe(true);
    await expect(verifyScryptPassword('StudentPass!2026', secondHash)).resolves.toBe(true);
    await expect(verifyScryptPassword('WrongPassword!2026', firstHash)).resolves.toBe(false);
  });

  it('rejects empty passwords and safely returns false on malformed or tampered hashes', async () => {
    await expect(hashScryptPassword('')).rejects.toThrow(TypeError);

    const validHash = await hashScryptPassword('ValidPassword!1');
    const parts = validHash.split('$');
    const badPowerOfTwoN = ['', 'scrypt', '30000', parts[3], parts[4], parts[5], parts[6]].join(
      '$',
    );
    const tooSmallN = ['', 'scrypt', '512', parts[3], parts[4], parts[5], parts[6]].join('$');
    const shortDigest = ['', 'scrypt', parts[2], parts[3], parts[4], parts[5], 'AAAA'].join('$');

    await expect(verifyScryptPassword('', validHash)).resolves.toBe(false);
    await expect(verifyScryptPassword('ValidPassword!1', '')).resolves.toBe(false);
    await expect(verifyScryptPassword('ValidPassword!1', '$2b$10$legacybcrypt')).resolves.toBe(
      false,
    );
    await expect(
      verifyScryptPassword('ValidPassword!1', '$scrypt$32768$8$1$onlyfive'),
    ).resolves.toBe(false);
    await expect(verifyScryptPassword('ValidPassword!1', badPowerOfTwoN)).resolves.toBe(false);
    await expect(verifyScryptPassword('ValidPassword!1', tooSmallN)).resolves.toBe(false);
    await expect(verifyScryptPassword('ValidPassword!1', shortDigest)).resolves.toBe(false);
  });
});

describe('database SSL resolution', () => {
  it('honors explicit DATABASE_SSL modes', () => {
    const supabaseUrl = 'postgresql://postgres:secret@db.demo.supabase.co:5432/postgres';

    expect(resolveSslConfig(supabaseUrl, { sslMode: 'disable' })).toBeUndefined();
    expect(resolveSslConfig(supabaseUrl, { sslMode: 'require' })).toEqual({
      rejectUnauthorized: false,
    });
    expect(resolveSslConfig(supabaseUrl, { sslMode: 'verify-full' })).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('resolves auto mode from URL sslmode query params, local hosts, and managed hosts', () => {
    expect(
      resolveSslConfig('postgresql://eva:pass@127.0.0.1:5432/eva_canteen', {
        sslMode: 'auto',
        nodeEnv: 'development',
      }),
    ).toBeUndefined();
    expect(
      resolveSslConfig('postgresql://eva:pass@postgres:5432/eva_canteen', {
        sslMode: 'auto',
        nodeEnv: 'development',
      }),
    ).toBeUndefined();
    expect(
      resolveSslConfig('postgresql://postgres:pass@aws-0-eu.pooler.supabase.com:6543/postgres', {
        sslMode: 'auto',
        nodeEnv: 'development',
      }),
    ).toEqual({ rejectUnauthorized: false });
    expect(
      resolveSslConfig('postgresql://eva:pass@custom-db.internal:5432/eva_canteen', {
        sslMode: 'auto',
        nodeEnv: 'production',
      }),
    ).toEqual({ rejectUnauthorized: false });
    expect(
      resolveSslConfig(
        'postgresql://postgres:pass@db.demo.supabase.co:5432/postgres?sslmode=disable',
        {
          sslMode: 'auto',
          nodeEnv: 'production',
        },
      ),
    ).toBeUndefined();
    expect(
      resolveSslConfig(
        'postgresql://postgres:pass@db.demo.supabase.co:5432/postgres?sslmode=verify-full',
        { sslMode: 'auto', nodeEnv: 'production' },
      ),
    ).toEqual({ rejectUnauthorized: true });
  });
});
