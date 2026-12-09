import { describe, expect, it } from 'vitest';
import {
  addStamp,
  emptyCard,
  type Card,
  type Reward,
} from '../../src/domain/card';
import type { LocalDate } from '../../src/domain/local-date';
import { useFreeRamen, useTopping } from '../../src/domain/rewards';
import { DEFAULT_RULES } from '../../src/domain/rules';
import {
  undo,
  undoClosesAt,
  undoWindow,
  type UndoableEvent,
} from '../../src/domain/undo';
import { day, makeCard } from './helpers';

const T = new Date('2026-12-09T19:00:00Z'); // the moment of the action
const after = (ms: number) => new Date(T.getTime() + ms);
const SECOND = 1000;

describe('undoWindow', () => {
  it.each([
    { name: 'right away', ms: 0, want: 'TOO_SOON' },
    { name: 'a double tap (0.999 s)', ms: 999, want: 'TOO_SOON' },
    { name: 'after 1 second', ms: SECOND, want: 'OPEN' },
    { name: 'after 1 minute', ms: 60 * SECOND, want: 'OPEN' },
    { name: 'just before 2 minutes', ms: 120 * SECOND - 1, want: 'OPEN' },
    { name: 'at 2 minutes', ms: 120 * SECOND, want: 'CLOSED' },
    { name: 'after 10 minutes', ms: 600 * SECOND, want: 'CLOSED' },
    {
      name: 'clocks a little apart (now before the action)',
      ms: -500,
      want: 'TOO_SOON',
    },
  ])('$name → $want', ({ ms, want }) => {
    expect(undoWindow(T, after(ms), DEFAULT_RULES)).toBe(want);
  });

  it('follows undoSeconds from the rules', () => {
    const rules = { ...DEFAULT_RULES, undoSeconds: 30 };
    expect(undoWindow(T, after(30 * SECOND), rules)).toBe('CLOSED');
  });
});

describe('undoClosesAt', () => {
  it('is 2 minutes after the action', () => {
    expect(undoClosesAt(T, DEFAULT_RULES)).toEqual(
      new Date('2026-12-09T19:02:00Z'),
    );
  });
});

// Helpers: do an action with the real rules and remember it as the API will.
type Done = { card: Card; event: UndoableEvent };

function stamp(before: Card, today: LocalDate): Done {
  const r = addStamp(before, today, DEFAULT_RULES);
  if (!r.ok) throw new Error(r.reason);
  const event: UndoableEvent = {
    kind: 'STAMP',
    at: T,
    cardNo: before.cardNo,
    stampsBefore: before.stamps,
    lastVisitBefore: before.lastVisitOn,
    unlocked: r.unlocked,
  };
  return { card: r.card, event };
}

function topping(before: Card, today: LocalDate): Done {
  const r = useTopping(before, today);
  if (!r.ok) throw new Error(r.reason);
  return {
    card: r.card,
    event: { kind: 'TOPPING', at: T, cardNo: before.cardNo },
  };
}

function freeRamen(before: Card, today: LocalDate): Done {
  const r = useFreeRamen(before, today);
  if (!r.ok) throw new Error(r.reason);
  return {
    card: r.card,
    event: { kind: 'FREE_RAMEN', at: T, cardBefore: before },
  };
}

const toppingReady: Reward = { status: 'READY', unlockedOn: day(5) };
const toppingUsed: Reward = {
  status: 'USED',
  unlockedOn: day(5),
  usedOn: day(6),
};
const ramenReady: Reward = { status: 'READY', unlockedOn: day(10) };
const fullCard = (t: Reward) =>
  makeCard({ stamps: 10, lastVisitOn: day(10), topping: t, ramen: ramenReady });

describe('undo puts the card back exactly as it was', () => {
  it.each([
    { name: 'the first stamp ever', before: emptyCard(day(1)), action: stamp },
    {
      name: 'an ordinary stamp',
      before: makeCard({ stamps: 3, lastVisitOn: day(3) }),
      action: stamp,
    },
    {
      name: 'the 5th stamp (unlocked the topping)',
      before: makeCard({ stamps: 4, lastVisitOn: day(4) }),
      action: stamp,
    },
    {
      name: 'the 10th stamp (unlocked the free ramen)',
      before: makeCard({
        stamps: 9,
        lastVisitOn: day(9),
        topping: toppingUsed,
      }),
      action: stamp,
    },
    {
      name: 'using the topping',
      before: makeCard({
        stamps: 6,
        lastVisitOn: day(12),
        topping: toppingReady,
      }),
      action: topping,
    },
    {
      name: 'the free ramen (topping already used)',
      before: fullCard(toppingUsed),
      action: freeRamen,
    },
    {
      name: 'the free ramen with the topping on it',
      before: fullCard(toppingReady),
      action: freeRamen,
    },
  ])('$name', ({ before, action }) => {
    const done = action(before, day(12));
    const result = undo(
      done.card,
      done.event,
      after(5 * SECOND),
      DEFAULT_RULES,
    );
    // toStrictEqual, not toEqual: it also fails on extra keys set to undefined.
    expect(result).toStrictEqual({ ok: true, card: before });
  });

  it('allows a new stamp the same day after a stamp is undone', () => {
    const before = makeCard({ stamps: 3, lastVisitOn: day(3) });
    const done = stamp(before, day(4));
    const result = undo(
      done.card,
      done.event,
      after(5 * SECOND),
      DEFAULT_RULES,
    );
    if (!result.ok) throw new Error(result.reason);
    expect(addStamp(result.card, day(4), DEFAULT_RULES)).toMatchObject({
      ok: true,
    });
  });

  it('does not change the card it was given', () => {
    const done = stamp(makeCard({ stamps: 4, lastVisitOn: day(4) }), day(5));
    const copy = structuredClone(done.card);
    undo(done.card, done.event, after(5 * SECOND), DEFAULT_RULES);
    expect(done.card).toEqual(copy);
  });
});

describe('undo is refused', () => {
  it.each([
    { name: 'in the first second (double tap)', ms: 500, reason: 'TOO_SOON' },
    { name: 'after 2 minutes', ms: 120 * SECOND, reason: 'UNDO_CLOSED' },
  ])('$name', ({ ms, reason }) => {
    const done = stamp(makeCard({ stamps: 3 }), day(4));
    expect(undo(done.card, done.event, after(ms), DEFAULT_RULES)).toEqual({
      ok: false,
      reason,
    });
  });

  const stampOnCard1: UndoableEvent = {
    kind: 'STAMP',
    at: T,
    cardNo: 1,
    stampsBefore: 9,
  };
  const firstStampOnCard1: UndoableEvent = {
    kind: 'STAMP',
    at: T,
    cardNo: 1,
    stampsBefore: 0,
  };
  const toppingOnCard1: UndoableEvent = { kind: 'TOPPING', at: T, cardNo: 1 };
  const ramenOnCard1: UndoableEvent = {
    kind: 'FREE_RAMEN',
    at: T,
    cardBefore: fullCard(toppingUsed),
  };

  it.each([
    {
      name: 'for a stamp after a free ramen started a new card',
      card: makeCard({ cardNo: 2, lastVisitOn: day(12) }),
      event: stampOnCard1,
    },
    {
      // Same stamp count as after the stamp, but on another card: only the
      // card number shows it changed.
      name: 'for a stamp on an older card (same stamp count)',
      card: makeCard({ cardNo: 2, stamps: 1, lastVisitOn: day(12) }),
      event: firstStampOnCard1,
    },
    {
      name: 'for a stamp that was already undone',
      card: makeCard({ stamps: 9, lastVisitOn: day(9) }),
      event: stampOnCard1,
    },
    {
      name: 'for a topping that is not used',
      card: makeCard({ stamps: 6, topping: toppingReady }),
      event: toppingOnCard1,
    },
    {
      name: 'for a topping after a new card started',
      card: makeCard({ cardNo: 2, topping: toppingUsed }),
      event: toppingOnCard1,
    },
    {
      name: 'for a free ramen when the new card has a stamp',
      card: makeCard({ cardNo: 2, stamps: 1 }),
      event: ramenOnCard1,
    },
    {
      name: 'for a free ramen that was already undone',
      card: fullCard(toppingUsed),
      event: ramenOnCard1,
    },
  ])('$name', ({ card, event }) => {
    expect(undo(card, event, after(5 * SECOND), DEFAULT_RULES)).toEqual({
      ok: false,
      reason: 'CARD_CHANGED',
    });
  });
});
