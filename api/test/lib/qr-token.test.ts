import { describe, expect, it } from 'vitest';
import {
  createQrToken,
  MAX_QR_SECONDS,
  qrKeyFromSecret,
  verifyQrToken,
  type QrCheck,
} from '../../src/lib/qr-token';

// Test keys only (the real key exists only in Secrets Manager).
const KEY = qrKeyFromSecret('test-only-qr-key-0123456789abcdefghijklmn');
const OTHER_KEY = qrKeyFromSecret('another-test-key-0123456789abcdefghijklm');

const MEMBER = '01JF0000000000000000000001';
const OTHER_MEMBER = '01JF0000000000000000000002';

// 10:11:00.250 UTC: the .250 checks that milliseconds are dropped.
const NOW = new Date('2026-12-12T10:11:00.250Z');
const SECONDS = 60;

// "Random" bytes 1, 2, …, 12, so the token is the same on every run.
const fixedRandom = (size: number) =>
  Buffer.from(Array.from({ length: size }, (_, i) => i + 1));

// Worked out separately with Python's hmac module (not with our code), so
// this test would catch a change in the format or the signing.
const KNOWN_TOKEN =
  'rq1.01JF0000000000000000000001.1797070320.AQIDBAUGBwgJCgsM.' +
  'I4eGf_SlMjdbK_DQs7YCsK4AFID08-ugzNW8VuM2d64';

const issued = createQrToken(MEMBER, KEY, NOW, SECONDS, fixedRandom);

/** A time this many milliseconds after NOW. */
const later = (ms: number) => new Date(NOW.getTime() + ms);

const refused = (reason: string): QrCheck => ({ ok: false, reason }) as QrCheck;

describe('createQrToken', () => {
  it('makes the known token for fixed inputs', () => {
    expect(issued.token).toBe(KNOWN_TOKEN);
    expect(issued.tokenId).toBe('AQIDBAUGBwgJCgsM');
    // 10:11:00 + 60 s (the .250 is dropped, so never longer than 60 s).
    expect(issued.expiresAt.toISOString()).toBe('2026-12-12T10:12:00.000Z');
  });

  it('fits a small QR code (version 6 holds 106 bytes at level M)', () => {
    expect(issued.token.length).toBe(102);
  });

  it('uses a new random id every time (real randomness)', () => {
    const a = createQrToken(MEMBER, KEY, NOW, SECONDS);
    const b = createQrToken(MEMBER, KEY, NOW, SECONDS);
    expect(a.tokenId).not.toBe(b.tokenId);
    expect(a.token).not.toBe(b.token);
    expect(verifyQrToken(a.token, KEY, NOW).ok).toBe(true);
  });

  it.each([
    ['lower case', MEMBER.toLowerCase()],
    ['with a dot (would add a part)', `${MEMBER.slice(0, 25)}.`],
    ['empty', ''],
  ])('refuses a member id that is %s', (_name, memberId) => {
    expect(() => createQrToken(memberId, KEY, NOW, SECONDS)).toThrow(
      'Invalid userId',
    );
  });

  it.each([0, -60, 1.5, Number.NaN, MAX_QR_SECONDS + 1])(
    'refuses qrSeconds = %s',
    (seconds) => {
      expect(() => createQrToken(MEMBER, KEY, NOW, seconds)).toThrow(
        'qrSeconds must be a whole number',
      );
    },
  );

  it('accepts 1 and MAX_QR_SECONDS seconds', () => {
    for (const seconds of [1, MAX_QR_SECONDS]) {
      const { expiresAt } = createQrToken(MEMBER, KEY, NOW, seconds);
      expect(expiresAt.getTime()).toBe(
        Math.floor(NOW.getTime() / 1000) * 1000 + seconds * 1000,
      );
    }
  });
});

describe('qrKeyFromSecret', () => {
  it('refuses a short secret without showing it', () => {
    const secret = 'short-secret-31-characters-long';
    expect(secret).toHaveLength(31);
    expect(() => qrKeyFromSecret(secret)).toThrow('too short');
    expect(() => qrKeyFromSecret(secret)).not.toThrow(secret);
  });

  it('accepts 32 characters', () => {
    expect(qrKeyFromSecret('x'.repeat(32))).toHaveLength(32);
  });
});

describe('verifyQrToken: a good token', () => {
  it('passes and gives back the member, the id and the expiry', () => {
    expect(verifyQrToken(issued.token, KEY, NOW)).toStrictEqual({
      ok: true,
      memberId: MEMBER,
      tokenId: 'AQIDBAUGBwgJCgsM',
      expiresAt: issued.expiresAt,
    });
  });

  it('still passes 1 ms before it expires', () => {
    const lastMoment = new Date(issued.expiresAt.getTime() - 1);
    expect(verifyQrToken(issued.token, KEY, lastMoment).ok).toBe(true);
  });
});

describe('verifyQrToken: expired tokens fail', () => {
  it.each([
    ['at the exact expiry time', issued.expiresAt],
    ['1 ms after', new Date(issued.expiresAt.getTime() + 1)],
    ['a day later', later(24 * 60 * 60 * 1000)],
  ])('%s', (_name, at) => {
    expect(verifyQrToken(issued.token, KEY, at)).toStrictEqual(
      refused('EXPIRED'),
    );
  });
});

describe('verifyQrToken: changed tokens fail', () => {
  const base64url =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const ulid = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

  /**
   * The same token with character `i` swapped for its "neighbour" in its
   * alphabet (position XOR 1: A↔B, C↔D, 0↔1 …). For the signature's LAST
   * character this changes only bits that base64url doesn't use, so the
   * decoded bytes stay the same: comparing bytes would wrongly accept it.
   */
  function changeOne(token: string, i: number): string {
    const ch = token[i];
    const alphabet = ulid.includes(ch) && i < 30 ? ulid : base64url;
    const swapped = alphabet[alphabet.indexOf(ch) ^ 1];
    return token.slice(0, i) + swapped + token.slice(i + 1);
  }

  // Every position except the dots (a changed dot is just MALFORMED).
  const positions = Array.from(issued.token, (_, i) => i).filter(
    (i) => issued.token[i] !== '.',
  );

  it.each(positions)('character %i changed: refused', (i) => {
    const changed = changeOne(issued.token, i);
    expect(changed).not.toBe(issued.token);
    const result = verifyQrToken(changed, KEY, NOW);
    expect(result.ok).toBe(false);
  });

  it('the last signature character changed in unused bits: BAD_SIGNATURE', () => {
    const last = issued.token.length - 1;
    expect(
      verifyQrToken(changeOne(issued.token, last), KEY, NOW),
    ).toStrictEqual(refused('BAD_SIGNATURE'));
  });

  it.each([
    [
      'a later expiry (a member trying to keep a code)',
      issued.token.replace('.1797070320.', '.1797070920.'),
    ],
    ['another member', issued.token.replace(MEMBER, OTHER_MEMBER)],
    [
      'another token id (to dodge the single-use check)',
      issued.token.replace('AQIDBAUGBwgJCgsM', 'AQIDBAUGBwgJCgsN'),
    ],
  ])('%s: BAD_SIGNATURE', (_name, changed) => {
    expect(changed).not.toBe(issued.token);
    expect(verifyQrToken(changed, KEY, NOW)).toStrictEqual(
      refused('BAD_SIGNATURE'),
    );
  });
});

describe('verifyQrToken: wrong-key tokens fail', () => {
  const foreign = createQrToken(MEMBER, OTHER_KEY, NOW, SECONDS, fixedRandom);

  it('a token signed with another key: BAD_SIGNATURE', () => {
    expect(verifyQrToken(foreign.token, KEY, NOW)).toStrictEqual(
      refused('BAD_SIGNATURE'),
    );
  });

  it('the signature is checked before the expiry', () => {
    expect(
      verifyQrToken(foreign.token, KEY, later(10 * 60 * 1000)),
    ).toStrictEqual(refused('BAD_SIGNATURE'));
  });
});

describe('verifyQrToken: not our token at all', () => {
  const [, member, expires, id, sig] = KNOWN_TOKEN.split('.');
  it.each([
    ['empty text', ''],
    ['a web address', 'https://example.com/'],
    ['a sign-in token (JWT)', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln'],
    ['4 parts', [`rq1`, member, expires, id].join('.')],
    ['6 parts', `${KNOWN_TOKEN}.extra`],
    ['another version', KNOWN_TOKEN.replace('rq1.', 'rq2.')],
    ['capital RQ1', KNOWN_TOKEN.replace('rq1.', 'RQ1.')],
    ['lower-case member id', KNOWN_TOKEN.replace(member, member.toLowerCase())],
    ['9-digit expiry', KNOWN_TOKEN.replace(expires, expires.slice(1))],
    [
      'expiry with a leading 0',
      KNOWN_TOKEN.replace(expires, `0${expires.slice(1)}`),
    ],
    ['token id too long', KNOWN_TOKEN.replace(id, `${id}A`)],
    ['signature with "=" padding', `${KNOWN_TOKEN}=`],
    ['signature too short', KNOWN_TOKEN.slice(0, -1)],
    ['signature one character too long', `${KNOWN_TOKEN}A`],
    ['a space at the end', `${KNOWN_TOKEN} `],
    ['very long text', `rq1.${'A'.repeat(300)}`],
    ['two signatures', `${KNOWN_TOKEN.slice(0, -sig.length)}${sig}${sig}`],
  ])('%s: MALFORMED', (_name, token) => {
    expect(verifyQrToken(token, KEY, NOW)).toStrictEqual(refused('MALFORMED'));
  });

  it.each([undefined, null, 42, {}, ['rq1']])(
    'a value that is not text (%s): MALFORMED',
    (value) => {
      expect(verifyQrToken(value, KEY, NOW)).toStrictEqual(
        refused('MALFORMED'),
      );
    },
  );

  it('never throws, whatever a camera reads', () => {
    const odd = [
      '....',
      '.'.repeat(500),
      '\u0000',
      'rq1.....',
      '😀'.repeat(60),
    ];
    for (const token of odd) {
      expect(() => verifyQrToken(token, KEY, NOW)).not.toThrow();
      expect(verifyQrToken(token, KEY, NOW).ok).toBe(false);
    }
  });
});
