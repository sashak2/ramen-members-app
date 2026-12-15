// The id of one Add stamp tap (M10.4), made on the tablet. It is a ULID
// (26 characters, like our other ids): 10 for the time in milliseconds + 16
// random. The server uses it as the stamp's event id and ClientRequestToken,
// so Try again sends the SAME id and the stamp is never added twice.
//
// Written here (16 lines) instead of adding the `ulid` package to the web
// app: the browser's own crypto.getRandomValues gives the random part.

// Crockford's base 32: digits and capitals without I, L, O and U.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newStampId(
  now: number = Date.now(),
  // Uint8Array<ArrayBuffer>: a byte array with its own memory (TypeScript 6
  // types typed arrays by the kind of buffer behind them).
  randomBytes: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) =>
    crypto.getRandomValues(bytes),
): string {
  if (!Number.isInteger(now) || now < 0 || now >= 2 ** 48) {
    throw new RangeError('now must be a time in milliseconds');
  }
  let time = '';
  let rest = now;
  for (let i = 0; i < 10; i += 1) {
    // The last character first: rest % 32 is the lowest 5 bits.
    time = ALPHABET[rest % 32] + time;
    rest = Math.floor(rest / 32);
  }
  // 16 random characters, one random byte each (only its low 5 bits are used).
  const random = Array.from(
    randomBytes(new Uint8Array(16)),
    (byte) => ALPHABET[byte % 32],
  ).join('');
  return time + random;
}
