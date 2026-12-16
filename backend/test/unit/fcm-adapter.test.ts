import crypto from 'node:crypto';
import { deleteApp, getApps } from 'firebase-admin/app';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseFirebaseServiceAccountB64 } from '../../src/infra/push/fcm.adapter.js';
import { createNotificationAdapter } from '../../src/infra/push/index.js';

function createEphemeralServiceAccountPayload(): {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
} {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  return {
    type: 'service_account',
    project_id: 'eva-canteen-test',
    private_key_id: 'test-key-id',
    private_key: privateKey,
    client_email: 'firebase-adminsdk@eva-canteen-test.iam.gserviceaccount.com',
  };
}

function toUrlSafeUnpaddedBase64(text: string): string {
  return Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('parseFirebaseServiceAccountB64', () => {
  it('parses standard single-line Base64 service account JSON', () => {
    const sample = createEphemeralServiceAccountPayload();
    const b64 = Buffer.from(JSON.stringify(sample), 'utf8').toString('base64');

    const parsed = parseFirebaseServiceAccountB64(b64) as Record<string, unknown>;
    expect(parsed.project_id).toBe(sample.project_id);
    expect(parsed.private_key).toBe(sample.private_key);
    expect(parsed.client_email).toBe(sample.client_email);
  });

  it('parses wrapped multi-line Base64 and URL-safe Base64 without padding', () => {
    const sample = createEphemeralServiceAccountPayload();
    const urlSafe = toUrlSafeUnpaddedBase64(JSON.stringify(sample));
    const wrapped = urlSafe.match(/.{1,64}/g)?.join('\r\n') ?? urlSafe;

    const parsed = parseFirebaseServiceAccountB64(`  "${wrapped}"  `) as Record<string, unknown>;
    expect(parsed.project_id).toBe(sample.project_id);
    expect(parsed.private_key).toBe(sample.private_key);
  });

  it('parses raw JSON directly including surrounding single quotes and UTF-8 BOM', () => {
    const sample = createEphemeralServiceAccountPayload();
    const rawJson = `\uFEFF'${JSON.stringify(sample)}'`;

    const parsed = parseFirebaseServiceAccountB64(rawJson) as Record<string, unknown>;
    expect(parsed.project_id).toBe(sample.project_id);
    expect(parsed.private_key).toBe(sample.private_key);
  });

  it('parses double-encoded JSON strings and normalizes escaped newlines in private keys', () => {
    const sample = createEphemeralServiceAccountPayload();
    const escapedPem = sample.private_key.replace(/\n/g, '\\n');
    const doubleEncoded = JSON.stringify(
      JSON.stringify({
        project_id: sample.project_id,
        private_key: escapedPem,
        privateKey: escapedPem,
        client_email: sample.client_email,
      }),
    );

    const parsed = parseFirebaseServiceAccountB64(doubleEncoded) as Record<string, unknown>;
    expect(parsed.private_key).toBe(sample.private_key);
    expect(parsed.privateKey).toBe(sample.private_key);
  });

  it('rejects non-object or invalid JSON payloads', () => {
    expect(() => parseFirebaseServiceAccountB64('not-valid-json-or-base64')).toThrow();
    expect(() =>
      parseFirebaseServiceAccountB64(Buffer.from('[1,2,3]', 'utf8').toString('base64')),
    ).toThrow(/JSON object/);
  });
});

describe('createNotificationAdapter', () => {
  afterEach(async () => {
    await Promise.all(getApps().map((app) => deleteApp(app)));
  });

  it('returns disabled NoopNotificationAdapter when neither credential env var is set', () => {
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();

    const adapter = createNotificationAdapter(
      { FIREBASE_SERVICE_ACCOUNT_B64: undefined, FIREBASE_SERVICE_ACCOUNT_JSON: undefined },
      { info, warn, error },
    );

    expect(adapter.enabled).toBe(false);
    expect(info).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('falls back to disabled NoopNotificationAdapter and logs error on malformed payload', () => {
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();

    const adapter = createNotificationAdapter(
      { FIREBASE_SERVICE_ACCOUNT_B64: 'definitely-broken-payload' },
      { info, warn, error },
    );

    expect(adapter.enabled).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('initializes FCM adapter from FIREBASE_SERVICE_ACCOUNT_JSON when B64 is unset', () => {
    const sample = createEphemeralServiceAccountPayload();
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();

    const adapter = createNotificationAdapter(
      {
        FIREBASE_SERVICE_ACCOUNT_B64: undefined,
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sample),
      },
      { info, warn, error },
    );

    expect(adapter.enabled).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
  });
});
