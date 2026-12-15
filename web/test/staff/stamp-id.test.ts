import { describe, expect, it } from 'vitest';
import { newStampId } from '../../src/staff/stamp-id';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// The api's ULID check (api/src/lib/keys.ts): the server must accept it.
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Reads the time back from the first 10 characters (the opposite way). */
function timeOf(id: string): number {
  return [...id.slice(0, 10)].reduce(
    (total, char) => total * 32 + ALPHABET.indexOf(char),
    0,
  );
}

describe('newStampId', () => {
  it('makes a ULID the server accepts', () => {
    expect(newStampId()).toMatch(ULID);
  });

  it('holds the time in its first 10 characters', () => {
    const now = Date.parse('2026-12-14T19:41:30.123Z');
    expect(timeOf(newStampId(now))).toBe(now);
  });

  it('later ids sort after earlier ones (as text, like the log)', () => {
    const now = Date.parse('2026-12-14T19:41:30.123Z');
    expect(newStampId(now) < newStampId(now + 1)).toBe(true);
  });

  it('uses the random bytes for the last 16 characters (low 5 bits each)', () => {
    const values = [
      0, 1, 31, 32, 33, 255, 64, 65, 10, 20, 30, 40, 50, 60, 70, 80,
    ];
    const bytes = (b: Uint8Array<ArrayBuffer>) => {
      b.set(values);
      return b;
    };
    // Worked out here, not typed by hand (M9 lesson 4): 32 → '0', 255 → 'Z'…
    const expected = values.map((v) => ALPHABET[v % 32]).join('');
    expect(expected.slice(0, 6)).toBe('01Z01Z');
    expect(newStampId(0, bytes)).toBe('0000000000' + expected);
  });

  it('two ids made in the same millisecond differ (random part)', () => {
    const now = Date.parse('2026-12-14T19:41:30.123Z');
    expect(newStampId(now)).not.toBe(newStampId(now));
  });

  it.each([-1, 1.5, 2 ** 48, Number.NaN])('refuses the time %s', (now) => {
    expect(() => newStampId(now)).toThrow(RangeError);
  });
});
