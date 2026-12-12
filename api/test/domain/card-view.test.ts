import { describe, expect, it } from 'vitest';
import type { Card } from '../../src/domain/card';
import { cardView, type CardView } from '../../src/domain/card-view';
import { DEFAULT_RULES, type Rules } from '../../src/domain/rules';
import { day, makeCard } from './helpers';

// day(1) = 2027-01-01. Rules: topping at 5, ramen at 10, reset after 180
// days, warning from 30 days before.
const TODAY = day(200);

/** The view of an empty 1st card today; rows change only what they test. */
function view(fields: Partial<CardView> = {}): CardView {
  return {
    today: TODAY,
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

describe('cardView: the design screens', () => {
  // Each row: the screen, the stored card, the view the screens get.
  it.each<[string, Card | null, CardView]>([
    ['new member, no card item yet', null, view()],
    [
      '2a: 3 stamps',
      makeCard({ stamps: 3, lastVisitOn: day(190) }),
      view({ stamps: 3 }),
    ],
    [
      '2b: 5 stamps, topping unlocked TODAY (ready from next visit)',
      makeCard({
        stamps: 5,
        lastVisitOn: TODAY,
        topping: { status: 'READY', unlockedOn: TODAY },
      }),
      view({ stamps: 5, topping: 'NEXT_VISIT' }),
    ],
    [
      '2b: 5 stamps, topping ready',
      makeCard({
        stamps: 5,
        lastVisitOn: day(199),
        topping: { status: 'READY', unlockedOn: day(199) },
      }),
      view({ stamps: 5, topping: 'READY' }),
    ],
    [
      '2c: 9 stamps, topping unused (warning)',
      makeCard({
        stamps: 9,
        lastVisitOn: day(199),
        topping: { status: 'READY', unlockedOn: day(150) },
      }),
      view({ stamps: 9, topping: 'READY', toppingEndsWithCard: true }),
    ],
    [
      '2c: 9 stamps, topping used (no warning)',
      makeCard({
        stamps: 9,
        lastVisitOn: day(199),
        topping: { status: 'USED', unlockedOn: day(150), usedOn: day(160) },
      }),
      view({ stamps: 9, topping: 'USED' }),
    ],
    [
      '2d: 10 stamps, free ramen ready + topping tag',
      makeCard({
        stamps: 10,
        lastVisitOn: day(199),
        topping: { status: 'READY', unlockedOn: day(150) },
        ramen: { status: 'READY', unlockedOn: day(199) },
      }),
      view({
        stamps: 10,
        topping: 'READY',
        ramen: 'READY',
        toppingEndsWithCard: true,
      }),
    ],
    [
      '2d: 10 stamps, free ramen unlocked TODAY',
      makeCard({
        stamps: 10,
        lastVisitOn: TODAY,
        topping: { status: 'USED', unlockedOn: day(150), usedOn: day(160) },
        ramen: { status: 'READY', unlockedOn: TODAY },
      }),
      view({ stamps: 10, topping: 'USED', ramen: 'NEXT_VISIT' }),
    ],
    [
      '2e: free ramen used today, 2nd card started',
      makeCard({ cardNo: 2, startedOn: TODAY, lastVisitOn: TODAY }),
      view({ cardNo: 2, label: '2nd card', newCardToday: true }),
    ],
    [
      '2e never shows for the 1st card (no free ramen came before it)',
      makeCard({ cardNo: 1, startedOn: TODAY, lastVisitOn: TODAY }),
      view(),
    ],
    [
      '2e is only for the day itself',
      makeCard({ cardNo: 2, startedOn: day(199), lastVisitOn: day(199) }),
      view({ cardNo: 2, label: '2nd card' }),
    ],
    [
      '2f: 3 stamps, resets in 30 days (first day of the warning)',
      // last visit day(50) → resets on day(230), 30 days after TODAY
      makeCard({ stamps: 3, lastVisitOn: day(50) }),
      view({ stamps: 3, resetsOn: day(230) }),
    ],
    [
      '2f: no warning 31 days before',
      makeCard({ stamps: 3, lastVisitOn: day(51) }),
      view({ stamps: 3 }),
    ],
    [
      '2f: warning on the last day to visit',
      makeCard({ stamps: 3, lastVisitOn: day(21) }), // resets on day(201)
      view({ stamps: 3, resetsOn: day(201) }),
    ],
    [
      '7: reset today: shown as reset, with what was lost',
      makeCard({
        cardNo: 3,
        stamps: 6,
        lastVisitOn: day(20), // resets on day(200) = TODAY
        topping: { status: 'READY', unlockedOn: day(19) },
      }),
      view({
        cardNo: 3,
        label: '3rd card', // a reset keeps the card number
        wasReset: { stamps: 6, rewards: ['TOPPING'] },
      }),
    ],
    [
      'a card with nothing to lose never resets or warns',
      makeCard({ cardNo: 2, lastVisitOn: day(1) }),
      view({ cardNo: 2, label: '2nd card' }),
    ],
  ])('%s', (_name, card, expected) => {
    expect(cardView(card, TODAY, DEFAULT_RULES)).toStrictEqual(expected);
  });
});

describe('cardView: follows the shop rules from CONFIG', () => {
  const shopRules: Rules = {
    ...DEFAULT_RULES,
    toppingAt: 6,
    ramenAt: 12,
    cardInactiveDays: 90,
    resetWarningDays: 10,
  };

  it('sends the shop numbers, and the topping warning moves with ramenAt', () => {
    const card = makeCard({
      stamps: 11,
      lastVisitOn: day(199),
      topping: { status: 'READY', unlockedOn: day(150) },
    });
    expect(cardView(card, TODAY, shopRules)).toMatchObject({
      toppingAt: 6,
      ramenAt: 12,
      toppingEndsWithCard: true,
    });
    // With the default rules (ramen at 10), 11 stamps is past the warning
    // point too, so check a count that differs: 10 of 12 is not "one before".
    expect(
      cardView({ ...card, stamps: 10 }, TODAY, shopRules).toppingEndsWithCard,
    ).toBe(false);
  });

  it('uses cardInactiveDays and resetWarningDays from CONFIG', () => {
    // 90-day reset: last visit day(115) → resets on day(205), 5 days left
    const card = makeCard({ stamps: 2, lastVisitOn: day(115) });
    expect(cardView(card, TODAY, shopRules)).toMatchObject({
      resetsOn: day(205),
      cardInactiveDays: 90,
      resetWarningDays: 10,
    });
    // With the default 180 days, the same card has no warning.
    expect(cardView(card, TODAY, DEFAULT_RULES).resetsOn).toBeNull();
  });
});

describe('cardView: is pure', () => {
  it("doesn't change the card it is given", () => {
    const card = makeCard({ stamps: 6, lastVisitOn: day(20) });
    const copy = structuredClone(card);
    cardView(card, TODAY, DEFAULT_RULES);
    expect(card).toStrictEqual(copy);
  });
});
