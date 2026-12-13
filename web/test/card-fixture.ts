// A test card as GET /me/card answers it (not a test file itself).
// An empty 1st card by default; tests pass only the fields they care about.
import type { MemberCard } from '../src/api';

export function makeCard(fields: Partial<MemberCard> = {}): MemberCard {
  return {
    today: '2026-12-11',
    cardNo: 1,
    label: '1st card',
    stamps: 0,
    toppingAt: 5,
    ramenAt: 10,
    cardInactiveDays: 180,
    resetWarningDays: 30,
    topping: 'NOT_UNLOCKED',
    ramen: 'NOT_UNLOCKED',
    toppingEndsWithCard: false,
    newCardToday: false,
    resetsOn: null,
    wasReset: null,
    ...fields,
  };
}

/** A made-up QR answer in the real format (not signed with a real key). */
export function makeQr(n = 1, refreshSeconds = 30) {
  return {
    token: `rq1.01JF0000000000000000000001.1797070320.AQIDBAUGBwgJCg${String(n).padStart(2, '0')}.${'S'.repeat(43)}`,
    expiresAt: '2026-12-12T10:12:00.000Z',
    refreshSeconds,
  };
}

/**
 * A fetch that answers GET /me/card with this card (or a status), and
 * GET /me/qr with a QR answer (M7.3), by the address it's called with.
 */
export function cardFetch(card: MemberCard | number) {
  return async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/me/qr')) {
      return new Response(JSON.stringify(makeQr()), { status: 200 });
    }
    return typeof card === 'number'
      ? new Response('{"error":"X"}', { status: card })
      : new Response(JSON.stringify(card), { status: 200 });
  };
}
