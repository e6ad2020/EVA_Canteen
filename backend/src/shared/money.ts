const MINOR_UNITS_PER_MAJOR = 100;

export function toMinorUnits(majorAmount: number): number {
  if (!Number.isFinite(majorAmount)) {
    throw new RangeError(`Expected a finite monetary amount, received: ${String(majorAmount)}`);
  }
  return Math.round((majorAmount + Number.EPSILON) * MINOR_UNITS_PER_MAJOR);
}

export function fromMinorUnits(minorUnits: number): number {
  if (!Number.isSafeInteger(minorUnits)) {
    throw new RangeError(`Expected a safe integer of minor units, received: ${String(minorUnits)}`);
  }
  return Number((minorUnits / MINOR_UNITS_PER_MAJOR).toFixed(2));
}

export function calculatePercentageDiscountMinor(
  baseMinor: number,
  discountPercent: number,
): number {
  if (!Number.isSafeInteger(baseMinor) || baseMinor < 0) {
    throw new RangeError(
      `baseMinor must be a non-negative safe integer, got: ${String(baseMinor)}`,
    );
  }
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new RangeError(
      `discountPercent must be within [0, 100], got: ${String(discountPercent)}`,
    );
  }
  if (baseMinor === 0 || discountPercent === 0) {
    return 0;
  }
  const discount = Math.round((baseMinor * discountPercent) / 100);
  return Math.min(baseMinor, Math.max(0, discount));
}
