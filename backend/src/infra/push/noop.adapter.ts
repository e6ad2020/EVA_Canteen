import type {
  MulticastPushMessage,
  MulticastPushResult,
  NotificationPort,
} from './notification.port.js';

export class NoopNotificationAdapter implements NotificationPort {
  public readonly enabled = false;

  sendMulticast(_message: MulticastPushMessage): Promise<MulticastPushResult> {
    return Promise.resolve({
      sent: 0,
      failed: 0,
      invalidTokens: [],
    });
  }
}
