const BUSINESS_DATE_PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
const WALL_CLOCK_PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getBusinessDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = BUSINESS_DATE_PARTS_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    BUSINESS_DATE_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function getWallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = WALL_CLOCK_PARTS_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    WALL_CLOCK_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function extractPartMap(parts: Intl.DateTimeFormatPart[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return map;
}

export function formatBusinessDate(date: Date, timeZone: string): string {
  const parts = extractPartMap(getBusinessDateFormatter(timeZone).formatToParts(date));
  const year = parts['year'] ?? '';
  const month = parts['month'] ?? '';
  const day = parts['day'] ?? '';
  if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) {
    throw new RangeError(`Unable to format business date for timezone "${timeZone}".`);
  }
  return `${year}-${month}-${day}`;
}

export function formatOrderNumber(pickupSequence: number, businessDate: string): string {
  if (!Number.isInteger(pickupSequence) || pickupSequence <= 0) {
    throw new RangeError(
      `pickupSequence must be a positive integer, got: ${String(pickupSequence)}`,
    );
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new RangeError(`Invalid businessDate "${businessDate}". Expected YYYY-MM-DD.`);
  }
  const yy = match[1].slice(-2);
  const seq = String(pickupSequence).padStart(3, '0');
  return `ORD-${yy}${match[2]}${match[3]}-${seq}`;
}

function getTimeZoneOffsetMs(utcInstant: Date, timeZone: string): number {
  const parts = extractPartMap(getWallClockFormatter(timeZone).formatToParts(utcInstant));
  const year = Number(parts['year']);
  const month = Number(parts['month']);
  const day = Number(parts['day']);
  const hour = Number(parts['hour']) % 24;
  const minute = Number(parts['minute']);
  const second = Number(parts['second']);

  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const instantSecMs = Math.floor(utcInstant.getTime() / 1000) * 1000;
  return wallAsUtcMs - instantSecMs;
}

export function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw new RangeError('Year, month, and day must be integers.');
  }

  const targetWallUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const firstGuess = new Date(
    targetWallUtcMs - getTimeZoneOffsetMs(new Date(targetWallUtcMs), timeZone),
  );
  const refinedOffsetMs = getTimeZoneOffsetMs(firstGuess, timeZone);
  return new Date(targetWallUtcMs - refinedOffsetMs);
}

export function getMonthUtcBounds(
  year: number,
  month: number,
  timeZone: string,
): { startUtc: Date; endUtc: Date } {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Month must be between 1 and 12, received: ${String(month)}`);
  }

  const startUtc = zonedMidnightToUtc(year, month, 1, timeZone);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const endUtc = zonedMidnightToUtc(nextYear, nextMonth, 1, timeZone);

  return { startUtc, endUtc };
}

export function getCurrentYearMonthInTimeZone(
  timeZone: string,
  now = new Date(),
): { year: number; month: number } {
  const businessDate = formatBusinessDate(now, timeZone);
  const [yearStr, monthStr] = businessDate.split('-');
  return {
    year: Number(yearStr),
    month: Number(monthStr),
  };
}
