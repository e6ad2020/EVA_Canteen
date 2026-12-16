import {
  ANDROID_ORDER_READY_CHANNEL_ID,
  ANDROID_ORDER_READY_COLOR,
  type MulticastPushMessage,
} from './notification.port.js';

export type PushLocale = 'en' | 'ar';

export interface LocalizedItemTranslation {
  en: string;
  ar: string;
}

export interface OrderReadyMessageItemInput {
  nameKey: string;
  quantity: number;
  isDiscount: boolean;
}

export function extractPickupNumber(orderNumber: string, pickupSequence?: number): string {
  if (
    typeof pickupSequence === 'number' &&
    Number.isInteger(pickupSequence) &&
    pickupSequence > 0
  ) {
    return `#${String(pickupSequence).padStart(3, '0')}`;
  }
  const trimmed = orderNumber.trim();
  const newMatch = /^ORD-\d{6}-(\d+)$/.exec(trimmed);
  if (newMatch?.[1]) {
    return `#${newMatch[1].padStart(3, '0')}`;
  }
  const legacyMatch = /^ORD-(\d+)-\d{2}-\d{2}-\d{4}$/.exec(trimmed);
  if (legacyMatch?.[1]) {
    return `#${legacyMatch[1].padStart(3, '0')}`;
  }
  return trimmed.length > 0 ? trimmed : '#';
}

export function normalizePushLocale(rawLocale: string | undefined | null): PushLocale {
  if (typeof rawLocale === 'string' && rawLocale.trim().toLowerCase().startsWith('ar')) {
    return 'ar';
  }
  return 'en';
}

export function resolvePublicAppOrigin(rawUrl: string | undefined | null): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || !parsed.host) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildOrderItemsSummary(
  items: readonly OrderReadyMessageItemInput[],
  locale: PushLocale,
  translationsByKey?: ReadonlyMap<string, LocalizedItemTranslation>,
): string {
  const regularItems = items.filter((item) => !item.isDiscount && item.quantity > 0);
  if (regularItems.length === 0) {
    return '';
  }

  const separator = locale === 'ar' ? '، ' : ', ';
  const namedParts: string[] = [];

  for (const item of regularItems) {
    const qty = Math.max(1, Math.round(item.quantity));
    const key = item.nameKey.trim();
    const trans = key && translationsByKey ? translationsByKey.get(key) : undefined;
    const localizedName =
      (trans && trans[locale].trim().length > 0 ? trans[locale].trim() : undefined) ??
      (trans && trans.en.trim().length > 0 ? trans.en.trim() : '');
    if (localizedName.length > 0) {
      namedParts.push(`${String(qty)}× ${localizedName}`);
    }
  }

  if (namedParts.length > 0) {
    const visible = namedParts.slice(0, 2);
    const remaining = namedParts.length - visible.length;
    if (remaining > 0) {
      visible.push(locale === 'ar' ? `+${String(remaining)} أخرى` : `+${String(remaining)} more`);
    }
    return visible.join(separator);
  }

  const totalQty = regularItems.reduce(
    (sum, item) => sum + Math.max(1, Math.round(item.quantity)),
    0,
  );
  if (locale === 'ar') {
    return totalQty === 1 ? 'صنف واحد' : `${String(totalQty)} أصناف`;
  }
  return totalQty === 1 ? '1 item' : `${String(totalQty)} items`;
}

export function buildOrderReadyLocalizedCopy(
  locale: PushLocale,
  pickupNumber: string,
  itemsSummary = '',
): { title: string; body: string } {
  const summaryPrefix = itemsSummary.length > 0 ? `${itemsSummary} • ` : '';
  if (locale === 'ar') {
    return {
      title: `✅ طلبك ${pickupNumber} جاهز للاستلام!`,
      body: `${summaryPrefix}اعرض رقم الاستلام ${pickupNumber} عند الكاونتر.`,
    };
  }
  return {
    title: `✅ Order ${pickupNumber} is ready for pickup!`,
    body: `${summaryPrefix}Show pass ${pickupNumber} at the counter.`,
  };
}

export function buildOrderReadyMulticastMessage(params: {
  orderId: string;
  orderNumber: string;
  pickupSequence: number;
  items: readonly OrderReadyMessageItemInput[];
  tokens: string[];
  locale: PushLocale;
  sentAt?: string;
  publicAppUrl?: string | null;
  translationsByKey?: ReadonlyMap<string, LocalizedItemTranslation>;
}): MulticastPushMessage {
  const pickupNumber = extractPickupNumber(params.orderNumber, params.pickupSequence);
  const locale = normalizePushLocale(params.locale);
  const itemsSummary = buildOrderItemsSummary(params.items, locale, params.translationsByKey);
  const copy = buildOrderReadyLocalizedCopy(locale, pickupNumber, itemsSummary);
  const appOrigin = resolvePublicAppOrigin(params.publicAppUrl);
  const sentAt = params.sentAt ?? new Date().toISOString();

  const webpush: MulticastPushMessage['webpush'] = {
    headers: {
      Urgency: 'high',
      TTL: '3600',
    },
    notification: {
      tag: params.orderId,
      renotify: true,
      icon: '/icons/Icon-192.png',
    },
  };

  if (appOrigin) {
    webpush.fcmOptions = {
      link: `${appOrigin}/orders?orderId=${encodeURIComponent(params.orderId)}`,
    };
  }

  return {
    tokens: params.tokens,
    notification: {
      title: copy.title,
      body: copy.body,
    },
    data: {
      type: 'order_ready',
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      pickupNumber,
      status: 'delivered',
      route: '/orders',
      sentAt,
    },
    android: {
      priority: 'high',
      ttl: 3_600_000,
      notification: {
        channelId: ANDROID_ORDER_READY_CHANNEL_ID,
        icon: 'ic_stat_eva_canteen',
        color: ANDROID_ORDER_READY_COLOR,
        tag: params.orderId,
        sound: 'default',
        defaultVibrateTimings: true,
        visibility: 'public',
        ticker: copy.title,
        clickAction: 'FLUTTER_NOTIFICATION_CLICK',
      },
    },
    apns: {
      headers: {
        'apns-priority': '10',
        'apns-collapse-id': params.orderId,
      },
      payload: {
        aps: {
          sound: 'default',
        },
      },
    },
    webpush,
  };
}
