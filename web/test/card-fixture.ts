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

/** A fetch that answers GET /me/card with this card (or a status). */
export function cardFetch(card: MemberCard | number) {
  return async () =>
    typeof card === 'number'
      ? new Response('{"error":"X"}', { status: card })
      : new Response(JSON.stringify(card), { status: 200 });
}
