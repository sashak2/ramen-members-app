import { describe, expect, it } from 'vitest';
import { emptyCard, type Reward } from '../../src/domain/card';
import {
  cardResetsOn,
  checkInactivityReset,
  hasSomethingToLose,
  resetWarningDate,
} from '../../src/domain/card-reset';
import { DEFAULT_RULES } from '../../src/domain/rules';
import { day, makeCard } from './helpers';

const toppingReady: Reward = { status: 'READY', unlockedOn: day(1) };
const toppingUsed: Reward = {
  status: 'USED',
  unlockedOn: day(1),
  usedOn: day(2),
};
const ramenReady: Reward = { status: 'READY', unlockedOn: day(1) };

describe('hasSomethingToLose', () => {
  it.each([
    { name: 'a new card', card: emptyCard(day(1)), want: false },
    {
      name: 'the new card after a free ramen',
      card: makeCard({ cardNo: 2, lastVisitOn: day(1) }),
      want: false,
    },
    { name: '1 stamp', card: makeCard({ stamps: 1 }), want: true },
    {
      name: '6 stamps, topping used',
      card: makeCard({ stamps: 6, topping: toppingUsed }),
      want: true,
    },
  ])('$name → $want', ({ card, want }) => {
    expect(hasSomethingToLose(card)).toBe(want);
  });
});

describe('cardResetsOn', () => {
  it.each([
    // The two examples from the docs: screen 2f and the requirements doc.
    {
      name: 'last visit 2026-07-11 (screen 2f: "resets on Jan 7")',
      lastVisitOn: '2026-07-11',
      want: '2027-01-07',
    },
    {
      name: 'last visit 2026-09-02 (requirements: "resets on March 1")',
      lastVisitOn: '2026-09-02',
      want: '2027-03-01',
    },
    { name: 'last visit day 1', lastVisitOn: day(1), want: day(181) },
  ])('$name → $want', ({ lastVisitOn, want }) => {
    const card = makeCard({ stamps: 3, lastVisitOn });
    expect(cardResetsOn(card, DEFAULT_RULES)).toBe(want);
  });

  it.each([
    { name: 'a card never used', card: emptyCard(day(1)) },
    {
      name: 'a card with nothing to lose',
      card: makeCard({ cardNo: 2, lastVisitOn: day(1) }),
    },
  ])('is undefined for $name', ({ card }) => {
    expect(cardResetsOn(card, DEFAULT_RULES)).toBeUndefined();
  });

  it('follows cardInactiveDays from the rules', () => {
    const rules = { ...DEFAULT_RULES, cardInactiveDays: 90 };
    const card = makeCard({ stamps: 3, lastVisitOn: day(1) });
    expect(cardResetsOn(card, rules)).toBe(day(91));
  });
});

describe('resetWarningDate', () => {
  // Last visit on day 1 → the card resets on day 181.
  const card = makeCard({ stamps: 3, lastVisitOn: day(1) });

  it.each([
    { name: 'the day after the visit', today: day(2), want: undefined },
    { name: '31 days before the reset', today: day(150), want: undefined },
    {
      name: '30 days before the reset (first warning day)',
      today: day(151),
      want: day(181),
    },
    { name: 'the last day to visit', today: day(180), want: day(181) },
    {
      name: 'the reset day (already reset, no warning)',
      today: day(181),
      want: undefined,
    },
  ])('$name → $want', ({ today, want }) => {
    expect(resetWarningDate(card, today, DEFAULT_RULES)).toBe(want);
  });

  it('shows nothing for a card with nothing to lose', () => {
    const fresh = makeCard({ cardNo: 2, lastVisitOn: day(1) });
    expect(resetWarningDate(fresh, day(170), DEFAULT_RULES)).toBeUndefined();
  });
});

describe('checkInactivityReset', () => {
  it.each([
    { name: 'the day before the reset', today: day(180), reset: false },
    { name: 'the reset day', today: day(181), reset: true },
    { name: 'a year later', today: day(400), reset: true },
  ])('$name → reset: $reset', ({ today, reset }) => {
    const card = makeCard({ stamps: 3, lastVisitOn: day(1) });
    expect(checkInactivityReset(card, today, DEFAULT_RULES).reset).toBe(reset);
  });

  it('gives back the same card when there is no reset', () => {
    const card = makeCard({ stamps: 3, lastVisitOn: day(1) });
    expect(checkInactivityReset(card, day(100), DEFAULT_RULES)).toEqual({
      reset: false,
      card,
    });
  });

  it('starts a fresh card with the same card number', () => {
    const card = makeCard({
      cardNo: 2,
      stamps: 3,
      startedOn: day(1),
      lastVisitOn: day(1),
    });
    const result = checkInactivityReset(card, day(200), DEFAULT_RULES);
    expect(result).toEqual({
      reset: true,
      card: { cardNo: 2, stamps: 0, startedOn: day(200) },
      lost: { stamps: 3, rewards: [] },
    });
  });

  it.each([
    {
      name: 'stamps only',
      stamps: 4,
      topping: undefined,
      ramen: undefined,
      rewards: [],
    },
    {
      name: 'an unused topping',
      stamps: 7,
      topping: toppingReady,
      ramen: undefined,
      rewards: ['TOPPING'],
    },
    {
      name: 'a used topping (not lost)',
      stamps: 7,
      topping: toppingUsed,
      ramen: undefined,
      rewards: [],
    },
    {
      name: 'a full card with both rewards',
      stamps: 10,
      topping: toppingReady,
      ramen: ramenReady,
      rewards: ['TOPPING', 'RAMEN'],
    },
  ])('lists what was lost: $name', ({ stamps, topping, ramen, rewards }) => {
    const card = makeCard({ stamps, topping, ramen, lastVisitOn: day(1) });
    expect(checkInactivityReset(card, day(181), DEFAULT_RULES)).toMatchObject({
      reset: true,
      lost: { stamps, rewards },
    });
  });

  it('never resets a card with nothing to lose', () => {
    const fresh = makeCard({ cardNo: 2, lastVisitOn: day(1) });
    expect(checkInactivityReset(fresh, day(999), DEFAULT_RULES).reset).toBe(
      false,
    );
  });

  it('does not change the card it was given', () => {
    const card = makeCard({
      stamps: 3,
      topping: toppingReady,
      lastVisitOn: day(1),
    });
    const copy = structuredClone(card);
    checkInactivityReset(card, day(181), DEFAULT_RULES);
    expect(card).toEqual(copy);
  });
});
