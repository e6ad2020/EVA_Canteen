import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging, type Message, type Messaging } from 'firebase-admin/messaging';

import {
  INVALID_TOKEN_ERROR_CODES,
  type MulticastPushMessage,
  type MulticastPushResult,
  type NotificationPort,
} from './notification.port.js';

const FCM_APP_NAME = 'eva-canteen-fcm';

export function parseFirebaseServiceAccountB64(b64: string): ServiceAccount {
  const decoded = Buffer.from(b64.trim(), 'base64').toString('utf8');
  const parsed: unknown = JSON.parse(decoded);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Firebase service account payload must be a JSON object.');
  }
  return parsed;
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
