import { describe, expect, it } from 'vitest';
import { addStamp, emptyCard, type Card } from '../../src/domain/card';
import { DEFAULT_RULES } from '../../src/domain/rules';
import { day, makeCard } from './helpers';

describe('emptyCard', () => {
  it('is the 1st card with 0 stamps', () => {
    expect(emptyCard(day(1))).toEqual({
      cardNo: 1,
      stamps: 0,
      startedOn: day(1),
    });
  });
});

describe('addStamp', () => {
  const ready = { status: 'READY' as const, unlockedOn: day(1) };

  it.each([
    {
      name: 'first stamp on a new card',
      card: makeCard(),
      today: day(1),
      stamps: 1,
      unlocked: undefined,
    },
    {
      name: '4th stamp unlocks nothing',
      card: makeCard({ stamps: 3, lastVisitOn: day(3) }),
      today: day(4),
      stamps: 4,
      unlocked: undefined,
    },
    {
      name: '5th stamp unlocks the topping',
      card: makeCard({ stamps: 4, lastVisitOn: day(4) }),
      today: day(5),
      stamps: 5,
      unlocked: 'TOPPING',
    },
    {
      name: '6th stamp unlocks nothing',
      card: makeCard({ stamps: 5, lastVisitOn: day(5), topping: ready }),
      today: day(6),
      stamps: 6,
      unlocked: undefined,
    },
    {
      name: '10th stamp unlocks the free ramen',
      card: makeCard({ stamps: 9, lastVisitOn: day(9), topping: ready }),
      today: day(10),
      stamps: 10,
      unlocked: 'RAMEN',
    },
    {
      name: 'a stamp months after the last visit',
      card: makeCard({ stamps: 2, lastVisitOn: day(1) }),
      today: day(90),
      stamps: 3,
      unlocked: undefined,
    },
  ])('$name', ({ card, today, stamps, unlocked }) => {
    const result = addStamp(card, today, DEFAULT_RULES);

    // `if (!result.ok)` narrows the union: below it, TypeScript knows result.card exists.
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.card.stamps).toBe(stamps);
    expect(result.card.lastVisitOn).toBe(today);
    expect(result.unlocked).toBe(unlocked);
  });

  it('saves the unlock day on the reward', () => {
    const result = addStamp(makeCard({ stamps: 4 }), day(5), DEFAULT_RULES);
    expect(result).toMatchObject({
      ok: true,
      card: { topping: { status: 'READY', unlockedOn: day(5) } },
    });
  });

  it('keeps an earlier reward unchanged', () => {
    const topping = {
      status: 'USED' as const,
      unlockedOn: day(5),
      usedOn: day(6),
    };
    const result = addStamp(
      makeCard({ stamps: 6, topping }),
      day(7),
      DEFAULT_RULES,
    );
    expect(result).toMatchObject({ ok: true, card: { topping } });
  });

  it.each([
    {
      name: 'a 2nd stamp on the same day',
      card: makeCard({ stamps: 3, lastVisitOn: day(4) }),
      today: day(4),
      reason: 'ALREADY_VISITED_TODAY',
    },
    {
      name: 'a stamp after a free ramen the same day',
      card: makeCard({ cardNo: 2, lastVisitOn: day(4) }),
      today: day(4),
      reason: 'ALREADY_VISITED_TODAY',
    },
    {
      name: 'an 11th stamp on a full card',
      card: makeCard({ stamps: 10, lastVisitOn: day(10) }),
      today: day(11),
      reason: 'CARD_FULL',
    },
  ])('blocks $name', ({ card, today, reason }) => {
    expect(addStamp(card, today, DEFAULT_RULES)).toEqual({ ok: false, reason });
  });

  it('follows the rules data, not fixed numbers', () => {
    const rules = { ...DEFAULT_RULES, toppingAt: 3, ramenAt: 6 };
    const result = addStamp(makeCard({ stamps: 2 }), day(3), rules);
    expect(result).toMatchObject({ ok: true, unlocked: 'TOPPING' });
  });

  it('does not change the card it was given', () => {
    const card: Card = makeCard({ stamps: 4, lastVisitOn: day(4) });
    const copy = structuredClone(card); // a deep copy to compare with afterwards
    addStamp(card, day(5), DEFAULT_RULES);
    expect(card).toEqual(copy);
  });
});
