import { describe, expect, it } from 'vitest';
import type { Card } from '../../src/domain/card';
import { DEFAULT_RULES, type Rules } from '../../src/domain/rules';
import {
  staffCardView,
  type StaffCardView,
} from '../../src/domain/staff-card-view';
import { day, makeCard } from './helpers';

// day(1) = 2027-01-01. Rules: topping at 5, ramen at 10, reset after 180 days.
const TODAY = day(200);

/** The staff view of an empty 1st card today; rows change only what they test. */
function view(fields: Partial<StaffCardView> = {}): StaffCardView {
  return {
    today: TODAY,
    label: '1st card',
    stamps: 0,
    toppingAt: 5,
    ramenAt: 10,
    topping: 'NOT_UNLOCKED',
    ramen: 'NOT_UNLOCKED',
    toppingEndsWithCard: false,
    visitedToday: false,
    freeRamenToday: false,
    lastVisitOn: null,
    wasReset: false,
    ...fields,
  };
}

describe('staffCardView: what staff see after a scan (screen 5)', () => {
  it.each<[string, Card | null, StaffCardView]>([
    ['new member, no card item yet', null, view()],
    [
      '4 stamps, last visit 3 days ago',
      makeCard({ stamps: 4, lastVisitOn: day(197) }),
      view({ stamps: 4, lastVisitOn: day(197) }),
    ],
    [
      'stamped earlier today: "Already stamped today"',
      makeCard({ stamps: 4, lastVisitOn: TODAY }),
      view({ stamps: 4, lastVisitOn: TODAY, visitedToday: true }),
    ],
    [
      'topping unlocked with today’s stamp: ready from next visit',
      makeCard({
        stamps: 5,
        lastVisitOn: TODAY,
        topping: { status: 'READY', unlockedOn: TODAY },
      }),
      view({
        stamps: 5,
        lastVisitOn: TODAY,
        visitedToday: true,
        topping: 'NEXT_VISIT',
      }),
    ],
    [
      'topping ready (unlocked on an earlier visit)',
      makeCard({
        stamps: 6,
        lastVisitOn: day(190),
        topping: { status: 'READY', unlockedOn: day(180) },
      }),
      view({ stamps: 6, lastVisitOn: day(190), topping: 'READY' }),
    ],
    [
      '10 stamps, ramen ready, topping unused (goes on the ramen)',
      makeCard({
        stamps: 10,
        lastVisitOn: day(199),
        topping: { status: 'READY', unlockedOn: day(150) },
        ramen: { status: 'READY', unlockedOn: day(199) },
      }),
      view({
        stamps: 10,
        lastVisitOn: day(199),
        topping: 'READY',
        ramen: 'READY',
        toppingEndsWithCard: true,
      }),
    ],
    [
      'free ramen used today: new card, no stamp today',
      makeCard({
        cardNo: 2,
        stamps: 0,
        startedOn: TODAY,
        lastVisitOn: TODAY,
      }),
      view({
        label: '2nd card',
        lastVisitOn: TODAY,
        visitedToday: true,
        freeRamenToday: true,
      }),
    ],
    [
      'no visit for 180 days: shown reset, no last visit, a stamp is allowed',
      makeCard({
        stamps: 7,
        lastVisitOn: day(20), // resets on day(200) = today
        topping: { status: 'READY', unlockedOn: day(10) },
      }),
      view({ wasReset: true }),
    ],
    [
      'one day before the reset: nothing changes yet',
      makeCard({ stamps: 7, lastVisitOn: day(21) }),
      view({ stamps: 7, lastVisitOn: day(21) }),
    ],
  ])('%s', (_name, card, expected) => {
    expect(staffCardView(card, TODAY, DEFAULT_RULES)).toStrictEqual(expected);
  });

  it('uses the shop’s numbers from CONFIG, not 5 and 10', () => {
    // 6 of 12 with the topping at 6: a hard-coded 5 or 10 would show here.
    const rules: Rules = { ...DEFAULT_RULES, toppingAt: 6, ramenAt: 12 };
    const card = makeCard({
      stamps: 6,
      lastVisitOn: day(199),
      topping: { status: 'READY', unlockedOn: day(199) },
    });
    expect(staffCardView(card, TODAY, rules)).toStrictEqual(
      view({
        stamps: 6,
        toppingAt: 6,
        ramenAt: 12,
        lastVisitOn: day(199),
        topping: 'READY',
      }),
    );
  });

  it('"today" is the date it is given (the branch’s date)', () => {
    // The same card seen on the visit day and the day after.
    const card = makeCard({ stamps: 3, lastVisitOn: day(199) });
    expect(staffCardView(card, day(199), DEFAULT_RULES).visitedToday).toBe(
      true,
    );
    expect(staffCardView(card, day(200), DEFAULT_RULES).visitedToday).toBe(
      false,
    );
  });

  it('never changes the card it is given', () => {
    const card = makeCard({ stamps: 7, lastVisitOn: day(20) });
    const copy = structuredClone(card);
    staffCardView(card, TODAY, DEFAULT_RULES);
    expect(card).toStrictEqual(copy);
  });

  it('holds no email and no member id (only what the screen shows)', () => {
    const shown = staffCardView(
      makeCard({ stamps: 2, lastVisitOn: day(199) }),
      TODAY,
      DEFAULT_RULES,
    );
    expect(Object.keys(shown).sort()).toStrictEqual(Object.keys(view()).sort());
    expect(JSON.stringify(shown)).not.toMatch(/@|memberId|userId/);
  });
});
