// "Today" for the shop = the date on the branch's wall calendar, not the UTC date.
// Example: 11 pm on Dec 8 in Vancouver is already Dec 9 in UTC, but a stamp
// given then must count for Dec 8.
//
// We use time zone NAMES ('America/Vancouver'), never fixed offsets like -8,
// because the law can change: BC stopped changing clocks after 2026-03-08 and
// is now UTC-7 all year. Node's built-in time zone data knows this from
// tzdata 2026b; the "no fall back" test fails on a Node that is too old.

/**
 * A calendar date like '2026-12-09' (year-month-day, no time, no time zone).
 * Dates in this format sort correctly as plain text, so `a < b` works.
 */
export type LocalDate = string;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * The local date at a moment in time, in a time zone such as 'America/Vancouver'.
 * Throws a RangeError for an unknown time zone or an invalid Date.
 */
export function localDate(at: Date, timeZone: string): LocalDate {
  // Intl (built into Node) knows every time zone and its daylight saving dates.
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // formatToParts gives pieces like { type: 'year', value: '2026' }.
  const parts = formatter.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The local clock time 'HH:MM' (24 hours) at a moment, in a time zone (M10.4:
 * "This card got a stamp at 12:41"). Same idea as localDate: the branch's
 * wall clock, never a fixed offset.
 */
export function localTime(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    // h23: 00–23. (hour12: false can print midnight as "24" in some engines.)
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('hour')}:${part('minute')}`;
}

/** True if the text is a real date in the 'YYYY-MM-DD' format. */
export function isLocalDate(text: string): boolean {
  if (!DATE_PATTERN.test(text)) return false;
  // '2026-02-30' matches the pattern but isn't a real day: JavaScript would
  // roll it over to March 2, so we check that the date comes back the same.
  return toIsoDate(toUtcMs(text)) === text;
}

/** The date `days` days later (or earlier, if `days` is negative). */
export function addDays(date: LocalDate, days: number): LocalDate {
  if (!Number.isInteger(days)) {
    throw new RangeError(`days must be a whole number, got ${days}`);
  }
  return toIsoDate(mustParse(date) + days * MS_PER_DAY);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((mustParse(to) - mustParse(from)) / MS_PER_DAY);
}

// We do date math at midnight UTC on purpose: UTC has no daylight saving,
// so every day is exactly 24 hours long and adding days never goes wrong.
function mustParse(date: LocalDate): number {
  if (!isLocalDate(date)) {
    throw new RangeError(`Not a date in YYYY-MM-DD format: '${date}'`);
  }
  return toUtcMs(date);
}

/** '2026-12-09' → milliseconds at midnight UTC on that day. */
function toUtcMs(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day); // months count from 0 in JavaScript
}

/** Milliseconds → '2026-12-09' (the first 10 characters of an ISO time in UTC). */
function toIsoDate(ms: number): LocalDate {
  return new Date(ms).toISOString().slice(0, 10);
}
