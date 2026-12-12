// The member's rotating QR code (M7): a short text that says "this member,
// until this time", signed so nobody can make or change one without the key.
//
//   rq1.<memberId>.<expires>.<tokenId>.<signature>
//
//   rq1        format name and version ("ramen QR, version 1")
//   memberId   the member's random id (ULID, the `userId` claim)
//   expires    when it stops working, in Unix seconds (seconds since 1970, UTC)
//   tokenId    12 random bytes as 16 base64url characters: a new one every
//              time, so the staff scan (M9) can refuse a code used before
//   signature  HMAC-SHA256 of everything before it, as 43 base64url characters
//
// HMAC = a "keyed hash": only someone with the secret key can compute the
// right signature for a text, and changing ONE character of the text gives a
// completely different signature. The member API makes tokens and the staff
// API checks them; both read the same key from Secrets Manager (M7.2).
// The token is signed, not encrypted: anyone who scans it can read the
// member's random id, which on its own says nothing about the person.
//
// Plain functions with no AWS code: the key and the clock are passed in, so
// tests can use a test key and a fixed time.

import {
  createHmac,
  randomBytes as nodeRandomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { checkQrTokenId, checkUserId } from './keys';

/** The first part of every token (also how the safe logger spots one). */
export const QR_TOKEN_PREFIX = 'rq1';

/** Bytes of randomness in a token id (12 bytes = 16 base64url characters). */
const TOKEN_ID_BYTES = 12;

/** Longest life a token may get, so a typo in CONFIG can't make 6000 s. */
export const MAX_QR_SECONDS = 300;

/** A real token is about 102 characters; anything much longer is junk. */
const MAX_TOKEN_LENGTH = 200;

/** A key needs at least 32 characters (256 bits for HMAC-SHA256). */
const MIN_KEY_LENGTH = 32;

// The parts of a token, checked before anything else is done with it.
const MEMBER_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const EXPIRES = /^[1-9][0-9]{9}$/; // 10 digits: years 2001 to 2286
const TOKEN_ID = /^[A-Za-z0-9_-]{16}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A signing key. A "branded" type: a plain Buffer can't be passed by
 * mistake, only one made by `qrKeyFromSecret`, which checks its length.
 */
export type QrKey = Buffer & { readonly __brand: 'QrKey' };

/** Turns the secret text from Secrets Manager into a key (checks its length). */
export function qrKeyFromSecret(secret: string): QrKey {
  if (secret.length < MIN_KEY_LENGTH) {
    // Never put the secret itself in the message.
    throw new Error(
      `QR signing key is too short (needs ${MIN_KEY_LENGTH} characters)`,
    );
  }
  return Buffer.from(secret, 'utf8') as QrKey;
}

/** What `createQrToken` gives back. */
export interface IssuedQrToken {
  /** The text to show as a QR code. */
  token: string;
  /** The random id inside it (M9 stores it in the single-use guard). */
  tokenId: string;
  /** When it stops working. */
  expiresAt: Date;
}

/** A function that returns n random bytes (tests pass a fixed one). */
export type RandomBytes = (size: number) => Buffer;

/** The signature of the first four parts, as base64url text. */
function sign(key: QrKey, unsigned: string): string {
  return createHmac('sha256', key).update(unsigned).digest('base64url');
}

/**
 * Makes a new token for this member, valid for `seconds` from `now`.
 * Throws on a bad member id or a bad number of seconds (our bug, not the
 * member's), so a broken token is never shown.
 */
export function createQrToken(
  memberId: string,
  key: QrKey,
  now: Date,
  seconds: number,
  randomBytes: RandomBytes = nodeRandomBytes,
): IssuedQrToken {
  checkUserId(memberId);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_QR_SECONDS) {
    throw new Error(
      `qrSeconds must be a whole number from 1 to ${MAX_QR_SECONDS}`,
    );
  }
  // Unix seconds. Math.floor drops the milliseconds, so a token never lives
  // longer than `seconds` (it can be up to 1 second shorter).
  const expires = Math.floor(now.getTime() / 1000) + seconds;
  const tokenId = checkQrTokenId(
    randomBytes(TOKEN_ID_BYTES).toString('base64url'),
  );
  const unsigned = [QR_TOKEN_PREFIX, memberId, expires, tokenId].join('.');
  return {
    token: `${unsigned}.${sign(key, unsigned)}`,
    tokenId,
    expiresAt: new Date(expires * 1000),
  };
}

/** Why a token was refused. M9 shows a message for each (screen 8c). */
export type QrRefusal =
  | 'MALFORMED' // not one of our tokens at all ("Not a member card")
  | 'BAD_SIGNATURE' // looks like ours, but changed or signed with another key
  | 'EXPIRED'; // ours and unchanged, but too old ("QR code expired")

/** The result of checking a token: a "discriminated union" on `ok`. */
export type QrCheck =
  | { ok: true; memberId: string; tokenId: string; expiresAt: Date }
  | { ok: false; reason: QrRefusal };

/**
 * Checks a scanned token. Never throws: a QR code from a camera is
 * untrusted input, so any text (or not even text) just gets a refusal.
 * Single use is NOT checked here; the staff scan does that (M9).
 */
export function verifyQrToken(token: unknown, key: QrKey, now: Date): QrCheck {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: 'MALFORMED' };
  }
  const parts = token.split('.');
  if (parts.length !== 5) return { ok: false, reason: 'MALFORMED' };
  // Array destructuring: the five parts get names, in order.
  const [prefix, memberId, expires, tokenId, signature] = parts;
  if (
    prefix !== QR_TOKEN_PREFIX ||
    !MEMBER_ID.test(memberId) ||
    !EXPIRES.test(expires) ||
    !TOKEN_ID.test(tokenId) ||
    !SIGNATURE.test(signature)
  ) {
    return { ok: false, reason: 'MALFORMED' };
  }

  // The signature is checked BEFORE trusting anything inside the token.
  // We compare the signature TEXT, not the decoded bytes: base64url text can
  // be changed in its last character without changing the bytes, and such a
  // changed token must fail too. timingSafeEqual takes the same time
  // whether the first or the last character differs, so an attacker can't
  // guess a signature character by character from response times.
  const expected = Buffer.from(sign(key, parts.slice(0, 4).join('.')));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: 'BAD_SIGNATURE' };
  }

  const expiresAt = new Date(Number(expires) * 1000);
  // From the exact expiry second on, the token no longer works.
  if (now.getTime() >= expiresAt.getTime()) {
    return { ok: false, reason: 'EXPIRED' };
  }
  return { ok: true, memberId, tokenId, expiresAt };
}
