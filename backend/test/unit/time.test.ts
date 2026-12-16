import { describe, expect, it } from 'vitest';

import { formatBusinessDate, formatOrderNumber, getMonthUtcBounds } from '../../src/shared/time.js';

describe('timezone-aware business date and month bounds', () => {
  it('formats business date in Africa/Cairo without UTC midnight drift', () => {
    // 22:30 UTC on Dec 15 = 00:30 EET (UTC+2) on Dec 16 in Africa/Cairo
    const instant = new Date('2026-12-15T22:30:00.000Z');
    expect(formatBusinessDate(instant, 'UTC')).toBe('2026-12-15');
    expect(formatBusinessDate(instant, 'Africa/Cairo')).toBe('2026-12-16');

    expect(formatOrderNumber(1, '2026-12-16')).toBe('ORD-261216-001');
    expect(formatOrderNumber(4, '2026-12-16')).toBe('ORD-261216-004');
    expect(formatOrderNumber(42, '2026-12-16')).toBe('ORD-261216-042');
    expect(formatOrderNumber(1234, '2026-12-16')).toBe('ORD-261216-1234');
  });

  it('computes exact UTC bounds for Africa/Cairo winter (UTC+2) and summer DST (UTC+3)', () => {
    const winterBounds = getMonthUtcBounds(2026, 12, 'Africa/Cairo');
    expect(winterBounds.startUtc.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(winterBounds.endUtc.toISOString()).toBe('2026-12-31T22:00:00.000Z');

    const summerBounds = getMonthUtcBounds(2026, 7, 'Africa/Cairo');
    expect(summerBounds.startUtc.toISOString()).toBe('2026-06-30T21:00:00.000Z');
    expect(summerBounds.endUtc.toISOString()).toBe('2026-07-31T21:00:00.000Z');

    const utcBounds = getMonthUtcBounds(2026, 2, 'UTC');
    expect(utcBounds.startUtc.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(utcBounds.endUtc.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});
