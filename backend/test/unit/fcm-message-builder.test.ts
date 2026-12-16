import { describe, expect, it } from 'vitest';

import {
  buildOrderItemsSummary,
  buildOrderReadyLocalizedCopy,
  buildOrderReadyMulticastMessage,
  normalizePushLocale,
  resolvePublicAppOrigin,
} from '../../src/infra/push/fcm-message-builder.js';

describe('FCM message builder', () => {
  it('builds localized EN and AR copies with item summaries and truncation counts', () => {
    const translations = new Map([
      ['item_name_pizza', { en: 'Pizza', ar: 'بيتزا' }],
      ['item_name_soda', { en: 'Soda', ar: 'صودا' }],
      ['item_name_fries', { en: 'Fries', ar: 'بطاطس' }],
    ]);

    const items = [
      { nameKey: 'item_name_pizza', quantity: 2, isDiscount: false },
      { nameKey: 'item_name_soda', quantity: 1, isDiscount: false },
      { nameKey: 'item_name_fries', quantity: 1, isDiscount: false },
      { nameKey: 'bundle_discount', quantity: 1, isDiscount: true },
    ];

    expect(buildOrderItemsSummary(items, 'en', translations)).toBe('2× Pizza, 1× Soda, +1 more');
    expect(buildOrderItemsSummary(items, 'ar', translations)).toBe('2× بيتزا، 1× صودا، +1 أخرى');

    const enCopy = buildOrderReadyLocalizedCopy('en', '#7', '2× Pizza');
    expect(enCopy.title).toContain('#7');
    expect(enCopy.body).toContain('2× Pizza');

    const arCopy = buildOrderReadyLocalizedCopy('ar', '#7', '2× بيتزا');
    expect(arCopy.title).toContain('#7');
    expect(arCopy.body).toContain('2× بيتزا');
  });

  it('validates HTTPS PUBLIC_APP_URL origins and builds Android/APNS/Webpush payloads', () => {
    expect(normalizePushLocale('ar-EG')).toBe('ar');
    expect(normalizePushLocale('en-US')).toBe('en');
    expect(resolvePublicAppOrigin('http://insecure.example.com')).toBeNull();
    expect(resolvePublicAppOrigin('https://canteen.example.com/subpath')).toBe(
      'https://canteen.example.com',
    );

    const msg = buildOrderReadyMulticastMessage({
      orderId: 'order-uuid-1',
      orderNumber: 'ORD-12-15-12-2026',
      pickupSequence: 12,
      items: [{ nameKey: 'item_name_unknown', quantity: 3, isDiscount: false }],
      tokens: ['token-a'],
      locale: 'en',
      publicAppUrl: 'https://canteen.example.com',
    });

    expect(msg.notification.title).toContain('#12');
    expect(msg.notification.body).toContain('3 items');
    expect(msg.android.notification.channelId).toBe('eva_order_ready_v1');
    expect(msg.apns.headers['apns-collapse-id']).toBe('order-uuid-1');
    expect(msg.webpush.fcmOptions?.link).toBe(
      'https://canteen.example.com/orders?orderId=order-uuid-1',
    );
  });
});
