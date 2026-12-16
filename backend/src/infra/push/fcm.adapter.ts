import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging, type Message, type Messaging } from 'firebase-admin/messaging';

import {
  INVALID_TOKEN_ERROR_CODES,
  type MulticastPushMessage,
  type MulticastPushResult,
  type NotificationPort,
} from './notification.port.js';

const FCM_APP_NAME = 'eva-canteen-fcm';

function unwrapMatchingQuotes(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('"') && value.endsWith('"')))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function parseJsonObjectCandidate(text: string): Record<string, unknown> | null {
  const normalized = text.replace(/^\uFEFF/, '').trim();
  if (!normalized.startsWith('{') && !normalized.startsWith('[') && !normalized.startsWith('"')) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
    if (typeof parsed === 'string') {
      const inner = parsed.replace(/^\uFEFF/, '').trim();
      if (inner.startsWith('{') || inner.startsWith('[')) {
        parsed = JSON.parse(inner);
      } else {
        return null;
      }
    }
  } catch {
    if (normalized.startsWith('"')) {
      return null;
    }
    throw new Error('Firebase service account payload is not valid JSON.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Firebase service account payload must be a JSON object.');
  }

  return parsed as Record<string, unknown>;
}

function normalizeServiceAccountObject(obj: Record<string, unknown>): ServiceAccount {
  const normalized: Record<string, unknown> = { ...obj };
  if (typeof normalized.private_key === 'string') {
    normalized.private_key = normalized.private_key.replace(/\\n/g, '\n');
  }
  if (typeof normalized.privateKey === 'string') {
    normalized.privateKey = normalized.privateKey.replace(/\\n/g, '\n');
  }
  return normalized;
}

export function parseFirebaseServiceAccountB64(rawInput: string): ServiceAccount {
  const cleaned = rawInput.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    throw new Error('Firebase service account payload is empty.');
  }

  const directObj = parseJsonObjectCandidate(cleaned);
  if (directObj) {
    return normalizeServiceAccountObject(directObj);
  }

  const unquoted = unwrapMatchingQuotes(cleaned)
    .replace(/^\uFEFF/, '')
    .trim();
  const unquotedObj = parseJsonObjectCandidate(unquoted);
  if (unquotedObj) {
    return normalizeServiceAccountObject(unquotedObj);
  }

  const compactB64 = unquoted.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const remainder = compactB64.length % 4;
  if (!compactB64 || remainder === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compactB64)) {
    throw new Error('Firebase service account payload is not valid JSON or Base64.');
  }

  const paddedB64 = remainder === 0 ? compactB64 : `${compactB64}${'='.repeat(4 - remainder)}`;
  const decoded = Buffer.from(paddedB64, 'base64')
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim();
  const decodedObj = parseJsonObjectCandidate(decoded);
  if (!decodedObj) {
    throw new Error('Firebase service account payload must be a JSON object.');
  }

  return normalizeServiceAccountObject(decodedObj);
}

export class FcmNotificationAdapter implements NotificationPort {
  public readonly enabled = true;
  private readonly messaging: Messaging;

  constructor(messaging: Messaging) {
    this.messaging = messaging;
  }

  static fromServiceAccountB64(b64: string): FcmNotificationAdapter {
    const serviceAccount = parseFirebaseServiceAccountB64(b64);
    const existingApp = getApps().find((candidate) => candidate.name === FCM_APP_NAME);
    const firebaseApp =
      existingApp ??
      initializeApp(
        {
          credential: cert(serviceAccount),
        },
        FCM_APP_NAME,
      );

    return new FcmNotificationAdapter(getMessaging(firebaseApp));
  }

  async sendMulticast(message: MulticastPushMessage): Promise<MulticastPushResult> {
    if (message.tokens.length === 0) {
      return { sent: 0, failed: 0, invalidTokens: [] };
    }

    const messages: Message[] = message.tokens.map((token) => ({
      token,
      notification: message.notification,
      data: message.data,
      android: message.android,
      apns: message.apns,
      webpush: message.webpush,
    }));

    const batchResponse = await this.messaging.sendEach(messages);
    const invalidTokens: string[] = [];

    for (let i = 0; i < batchResponse.responses.length; i += 1) {
      const item = batchResponse.responses[i];
      if (!item || item.success) {
        continue;
      }
      const code = item.error?.code;
      const targetToken = message.tokens[i];
      if (code && INVALID_TOKEN_ERROR_CODES.has(code) && targetToken) {
        invalidTokens.push(targetToken);
      }
    }

    return {
      sent: batchResponse.successCount,
      failed: batchResponse.failureCount,
      invalidTokens,
    };
  }
}
