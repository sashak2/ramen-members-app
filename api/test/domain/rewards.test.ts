import { describe, expect, it } from 'vitest';
import type { Reward } from '../../src/domain/card';
import {
  rewardState,
  toppingEndsWithThisCard,
  useFreeRamen,
  useTopping,
} from '../../src/domain/rewards';
import { DEFAULT_RULES } from '../../src/domain/rules';
import { day, makeCard } from './helpers';

// Rewards used in the tables below.
const unlockedDay5: Reward = { status: 'READY', unlockedOn: day(5) };
const usedDay6: Reward = { status: 'USED', unlockedOn: day(5), usedOn: day(6) };

describe('rewardState', () => {
  it.each([
    {
      name: 'no reward yet',
      reward: undefined,
      today: day(5),
      want: 'NOT_UNLOCKED',
    },
    {
      name: 'unlocked today',
      reward: unlockedDay5,
      today: day(5),
      want: 'NEXT_VISIT',
    },
    {
      name: 'unlocked yesterday',
      reward: unlockedDay5,
      today: day(6),
      want: 'READY',
    },
    {
      name: 'unlocked weeks ago',
      reward: unlockedDay5,
      today: day(40),
      want: 'READY',
    },
    { name: 'already used', reward: usedDay6, today: day(7), want: 'USED' },
  ])('$name → $want', ({ reward, today, want }) => {
    expect(rewardState(reward, today)).toBe(want);
  });
});

describe('useTopping', () => {
  it('uses a ready topping and keeps the stamps', () => {
    const card = makeCard({
      stamps: 6,
      lastVisitOn: day(6),
      topping: unlockedDay5,
    });
    expect(useTopping(card, day(6))).toEqual({
      ok: true,
      card: {
        ...card,
        topping: { status: 'USED', unlockedOn: day(5), usedOn: day(6) },
      },
    });
  });

  it.each([
    {
      name: 'before 5 stamps',
      topping: undefined,
      today: day(4),
      reason: 'NOT_UNLOCKED',
    },
    {
      name: 'on the visit that unlocked it',
      topping: unlockedDay5,
      today: day(5),
      reason: 'NEXT_VISIT',
    },
    { name: 'a second time', topping: usedDay6, today: day(7), reason: 'USED' },
  ])('is refused $name', ({ topping, today, reason }) => {
    const card = makeCard({ stamps: 5, topping });
    expect(useTopping(card, today)).toEqual({ ok: false, reason });
  });
});

describe('useFreeRamen', () => {
  const ramenDay10: Reward = { status: 'READY', unlockedOn: day(10) };
  const fullCard = (topping: Reward) =>
    makeCard({
      cardNo: 3,
      stamps: 10,
      lastVisitOn: day(10),
      topping,
      ramen: ramenDay10,
    });

  it('starts a new card at 0 that counts today as a visit', () => {
    const result = useFreeRamen(fullCard(usedDay6), day(12));
    expect(result).toEqual({
      ok: true,
      card: { cardNo: 4, stamps: 0, startedOn: day(12), lastVisitOn: day(12) },
      used: ['RAMEN'],
    });
  });

  it('adds an unused topping to the ramen (one log row each)', () => {
    const result = useFreeRamen(fullCard(unlockedDay5), day(12));
    expect(result).toMatchObject({ ok: true, used: ['RAMEN', 'TOPPING'] });
  });

  it.each([
    {
      name: 'at 9 stamps',
      card: makeCard({ stamps: 9, topping: unlockedDay5 }),
      today: day(10),
      reason: 'NOT_UNLOCKED',
    },
    {
      name: 'on the visit of the 10th stamp',
      card: fullCard(usedDay6),
      today: day(10),
      reason: 'NEXT_VISIT',
    },
  ])('is refused $name', ({ card, today, reason }) => {
    expect(useFreeRamen(card, today)).toEqual({ ok: false, reason });
  });
});

describe('toppingEndsWithThisCard', () => {
  it.each([
    {
      name: '8 stamps, topping unused',
      stamps: 8,
      topping: unlockedDay5,
      want: false,
    },
    {
      name: '9 stamps, topping unused',
      stamps: 9,
      topping: unlockedDay5,
      want: true,
    },
    {
      name: '10 stamps, topping unused',
      stamps: 10,
      topping: unlockedDay5,
      want: true,
    },
    {
      name: '9 stamps, topping already used',
      stamps: 9,
      topping: usedDay6,
      want: false,
    },
    {
      name: '9 stamps, no topping (rules changed)',
      stamps: 9,
      topping: undefined,
      want: false,
    },
  ])('$name → $want', ({ stamps, topping, want }) => {
    const card = makeCard({ stamps, topping });
    expect(toppingEndsWithThisCard(card, day(20), DEFAULT_RULES)).toBe(want);
  });
});
