export const ANDROID_ORDER_READY_CHANNEL_ID = 'eva_order_ready_v1';
export const ANDROID_ORDER_READY_COLOR = '#10B981';
export const MAX_MULTICAST_TOKENS = 500;

export const INVALID_TOKEN_ERROR_CODES = new Set<string>([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export interface MulticastPushMessage {
  tokens: string[];
  notification: {
    title: string;
    body: string;
  };
  data: Record<string, string>;
  android: {
    priority: 'high';
    ttl: number;
    notification: {
      channelId: string;
      icon: string;
      color: string;
      tag: string;
      sound: string;
      defaultVibrateTimings: boolean;
      visibility: 'public';
      ticker: string;
      clickAction: string;
    };
  };
  apns: {
    headers: Record<string, string>;
    payload: {
      aps: {
        sound: string;
      };
    };
  };
  webpush: {
    headers: Record<string, string>;
    notification: {
      tag: string;
      renotify: boolean;
      icon: string;
    };
    fcmOptions?: {
      link: string;
    };
  };
}

export interface MulticastPushResult {
  sent: number;
  failed: number;
  invalidTokens: string[];
}

export interface NotificationPort {
  readonly enabled: boolean;
  sendMulticast(message: MulticastPushMessage): Promise<MulticastPushResult>;
}
