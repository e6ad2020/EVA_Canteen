import { describe, expect, it } from 'vitest';

import {
  calculatePercentageDiscountMinor,
  fromMinorUnits,
  toMinorUnits,
} from '../../src/shared/money.js';

describe('money minor-unit helpers', () => {
  it('converts major amounts to minor units without floating-point drift', () => {
    expect(toMinorUnits(0)).toBe(0);
    expect(toMinorUnits(19.99)).toBe(1999);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(toMinorUnits(1.005)).toBe(101);
  });

  it('converts minor units back to decimal major values cleanly', () => {
    expect(fromMinorUnits(0)).toBe(0);
    expect(fromMinorUnits(1999)).toBe(19.99);
    expect(fromMinorUnits(-6550)).toBe(-65.5);
  });

  it('rejects non-finite and non-integer inputs', () => {
    expect(() => toMinorUnits(Number.NaN)).toThrow(RangeError);
    expect(() => toMinorUnits(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => fromMinorUnits(12.5)).toThrow(RangeError);
  });

  it('computes percentage discounts safely in integer minor units', () => {
    // 65.00 + 35.00 + 15.00 = 115.00 (11500 minor); 15% discount = 1725 minor (17.25)
    expect(calculatePercentageDiscountMinor(11500, 15)).toBe(1725);
    expect(calculatePercentageDiscountMinor(4000, 15)).toBe(600);
    expect(calculatePercentageDiscountMinor(4000, 0)).toBe(0);
    expect(calculatePercentageDiscountMinor(0, 20)).toBe(0);
    expect(calculatePercentageDiscountMinor(1000, 100)).toBe(1000);
  });

  it('rejects out-of-range discount arguments', () => {
    expect(() => calculatePercentageDiscountMinor(-100, 10)).toThrow(RangeError);
    expect(() => calculatePercentageDiscountMinor(1000, -5)).toThrow(RangeError);
    expect(() => calculatePercentageDiscountMinor(1000, 101)).toThrow(RangeError);
  });
});
