import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  isLocalDate,
  localDate,
  localTime,
} from '../../src/domain/local-date';

const VANCOUVER = 'America/Vancouver';

// BC history (IANA time zone database, tzdata 2026b and later):
// - until 2026-03-08: Pacific Standard Time in winter (UTC-8), daylight time in summer (UTC-7)
// - 2026-03-08 at 2 am: the last clock change; since then UTC-7 all year
describe('localDate', () => {
  // A table: each row is one example. it.each runs the same test once per row,
  // and $name in the title is replaced with the row's name.
  it.each([
    {
      name: 'winter 2025 (UTC-8): 11:59:59 pm is still the same day',
      utc: '2025-12-09T07:59:59Z',
      zone: VANCOUVER,
      want: '2025-12-08',
    },
    {
      name: 'winter 2025 (UTC-8): midnight starts the next day',
      utc: '2025-12-09T08:00:00Z',
      zone: VANCOUVER,
      want: '2025-12-09',
    },
    {
      name: 'the evening before the last clock change',
      utc: '2026-03-08T07:59:59Z',
      zone: VANCOUVER,
      want: '2026-03-07',
    },
    {
      name: '1:59 am on the day of the last clock change',
      utc: '2026-03-08T09:59:59Z',
      zone: VANCOUVER,
      want: '2026-03-08',
    },
    {
      name: 'winter 2026 (UTC-7): 11:59:59 pm is still the same day',
      utc: '2026-12-09T06:59:59Z',
      zone: VANCOUVER,
      want: '2026-12-08',
    },
    {
      name: 'winter 2026 (UTC-7): midnight starts the next day',
      utc: '2026-12-09T07:00:00Z',
      zone: VANCOUVER,
      want: '2026-12-09',
    },
    // With time zone data older than 2026b, Node would still "fall back" in
    // Nov 2026 and say 11:59 pm on Dec 8. This row fails on such a Node.
    {
      name: 'no fall back in Nov 2026: 12:59 am, not 11:59 pm',
      utc: '2026-12-09T07:59:59Z',
      zone: VANCOUVER,
      want: '2026-12-09',
    },
    {
      name: 'summer 2027 (UTC-7): 11:59:59 pm is still the same day',
      utc: '2027-07-01T06:59:59Z',
      zone: VANCOUVER,
      want: '2027-06-30',
    },
    {
      name: "New Year's Eve 2026 at 11:59:59 pm",
      utc: '2027-01-01T06:59:59Z',
      zone: VANCOUVER,
      want: '2026-12-31',
    },
    {
      name: 'the same moment in UTC is already the next day',
      utc: '2026-12-09T06:59:59Z',
      zone: 'UTC',
      want: '2026-12-09',
    },
  ])('$name', ({ utc, zone, want }) => {
    expect(localDate(new Date(utc), zone)).toBe(want);
  });

  it('throws for an unknown time zone', () => {
    expect(() => localDate(new Date(), 'Mars/Olympus')).toThrow(RangeError);
  });

  it('throws for an invalid Date', () => {
    expect(() => localDate(new Date('not a date'), VANCOUVER)).toThrow(
      RangeError,
    );
  });
});

describe('localTime (M10.4)', () => {
  it.each([
    // 19:41 UTC = 12:41 in Vancouver (UTC-7 all year since 2026).
    ['2026-12-14T19:41:30Z', 'America/Vancouver', '12:41'],
    // Just after local midnight: 00:05, never "24:05".
    ['2026-12-15T07:05:00Z', 'America/Vancouver', '00:05'],
    // Toronto is UTC-5 in December.
    ['2026-12-14T19:41:00Z', 'America/Toronto', '14:41'],
  ])('%s in %s is %s', (utc, zone, want) => {
    expect(localTime(new Date(utc), zone)).toBe(want);
  });
});

describe('isLocalDate', () => {
  it.each([
    { text: '2026-12-09', want: true },
    { text: '2028-02-29', want: true }, // 2028 is a leap year
    { text: '2027-02-29', want: false }, // 2027 is not
    { text: '2026-02-30', want: false },
    { text: '2026-13-01', want: false },
    { text: '2026-12-9', want: false },
    { text: '2026-12-09T00:00', want: false },
    { text: '', want: false },
  ])("'$text' → $want", ({ text, want }) => {
    expect(isLocalDate(text)).toBe(want);
  });
});

describe('addDays', () => {
  it.each([
    { date: '2026-12-09', days: 1, want: '2026-12-10' },
    { date: '2026-12-31', days: 1, want: '2027-01-01' },
    { date: '2028-02-28', days: 1, want: '2028-02-29' },
    { date: '2027-02-28', days: 1, want: '2027-03-01' },
    { date: '2026-03-07', days: 1, want: '2026-03-08' }, // over the last clock change
    { date: '2026-12-09', days: 0, want: '2026-12-09' },
    { date: '2026-12-09', days: -9, want: '2026-11-30' },
    { date: '2026-12-09', days: 180, want: '2027-06-07' }, // the card reset gap
  ])('$date + $days days = $want', ({ date, days, want }) => {
    expect(addDays(date, days)).toBe(want);
  });

  it.each(['2026-02-30', '2026-12-9', 'tomorrow'])(
    "throws for the bad date '%s'",
    (date) => {
      expect(() => addDays(date, 1)).toThrow(RangeError);
    },
  );

  it('throws for a part of a day', () => {
    expect(() => addDays('2026-12-09', 0.5)).toThrow(RangeError);
  });
});

describe('daysBetween', () => {
  it.each([
    { from: '2026-12-09', to: '2026-12-09', want: 0 },
    { from: '2026-12-09', to: '2026-12-10', want: 1 },
    { from: '2026-12-10', to: '2026-12-09', want: -1 },
    { from: '2026-03-07', to: '2026-03-09', want: 2 }, // over the last clock change
    { from: '2028-01-01', to: '2029-01-01', want: 366 }, // leap year
    { from: '2026-12-09', to: '2027-06-07', want: 180 },
  ])('$from → $to = $want', ({ from, to, want }) => {
    expect(daysBetween(from, to)).toBe(want);
  });

  it('throws for a bad date', () => {
    expect(() => daysBetween('2026-12-09', '12/10/2026')).toThrow(RangeError);
  });
});
