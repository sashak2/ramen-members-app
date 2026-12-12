import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MemberCard } from '../src/api';
import {
  nextText,
  resetBanner,
  rewardBanner,
  shortDate,
  showToppingTag,
  stamps,
  warningLead,
  wasResetMessage,
} from '../src/card-texts';
import { makeCard } from './card-fixture';

const TOPPING_READY = { topping: 'READY' } as const;
const TOPPING_USED = { topping: 'USED' } as const;

describe('rewardBanner (the red banner, 2b–2d)', () => {
  it.each<[string, Partial<MemberCard>, string | null, string | null]>([
    ['2a: no reward yet', { stamps: 3 }, null, null],
    [
      '2b: topping unlocked today',
      { stamps: 5, topping: 'NEXT_VISIT' },
      'Free topping unlocked!',
      'Ready from your next visit. Show this card when you order.',
    ],
    [
      '2b: topping ready',
      { stamps: 5, ...TOPPING_READY },
      'Free topping ready',
      'Show this card when you order and tell staff you want it.',
    ],
    ['topping used, ramen not yet', { stamps: 7, ...TOPPING_USED }, null, null],
    [
      '2d: ramen unlocked today',
      { stamps: 10, ...TOPPING_USED, ramen: 'NEXT_VISIT' },
      'Free ramen unlocked!',
      'Ready from your next visit. Show this card when you order.',
    ],
    [
      '2d: ramen ready, topping used',
      { stamps: 10, ...TOPPING_USED, ramen: 'READY' },
      'Free ramen ready',
      'Show this card when you order.',
    ],
    [
      '2d: ramen ready, topping unused',
      {
        stamps: 10,
        ...TOPPING_READY,
        ramen: 'READY',
        toppingEndsWithCard: true,
      },
      'Free ramen ready',
      'Show this card when you order. Your topping goes on the free ramen.',
    ],
  ])('%s', (_name, fields, title, text) => {
    const banner = rewardBanner(makeCard(fields));
    expect(banner?.title ?? null).toBe(title);
    expect(banner?.text ?? null).toBe(text);
  });
});

describe('showToppingTag ("+ Free topping" on the ramen banner)', () => {
  it.each<[string, Partial<MemberCard>, boolean]>([
    [
      'ramen ready, topping unused',
      { ramen: 'READY', toppingEndsWithCard: true },
      true,
    ],
    [
      'ramen unlocked today, topping unused',
      { ramen: 'NEXT_VISIT', toppingEndsWithCard: true },
      true,
    ],
    [
      'ramen ready, topping used',
      { ramen: 'READY', toppingEndsWithCard: false },
      false,
    ],
    [
      '9 stamps: warning, but no ramen yet',
      { stamps: 9, toppingEndsWithCard: true },
      false,
    ],
  ])('%s → %s', (_name, fields, expected) => {
    expect(showToppingTag(makeCard(fields))).toBe(expected);
  });
});

describe('nextText (the pink line)', () => {
  it.each<[Partial<MemberCard>, string]>([
    [{ stamps: 0 }, '5 more stamps for a free topping'],
    [{ stamps: 3 }, '2 more stamps for a free topping'],
    [{ stamps: 4 }, '1 more stamp for a free topping'],
    [{ stamps: 5, ...TOPPING_READY }, '5 more stamps for free ramen'],
    [
      { stamps: 6, ...TOPPING_USED },
      'Free topping used · 4 more stamps for free ramen',
    ],
    [{ stamps: 8, ...TOPPING_READY }, '2 more stamps for free ramen'],
    [
      { stamps: 9, ...TOPPING_READY, toppingEndsWithCard: true },
      '1 more stamp unlocks free ramen. Topping still unused? It can go on the free ramen.',
    ],
    [
      { stamps: 9, ...TOPPING_USED },
      'Free topping used · 1 more stamp for free ramen',
    ],
    [
      { stamps: 10, ramen: 'READY' },
      'Card full. Using the free ramen starts a new card.',
    ],
    // The shop's numbers from CONFIG, not 5 and 10:
    [
      { stamps: 2, toppingAt: 6, ramenAt: 12 },
      '4 more stamps for a free topping',
    ],
    [
      { stamps: 5, toppingAt: 6, ramenAt: 12 },
      '1 more stamp for a free topping',
    ],
    [
      { stamps: 7, toppingAt: 6, ramenAt: 12, ...TOPPING_USED },
      'Free topping used · 5 more stamps for free ramen',
    ],
    [
      {
        stamps: 11,
        toppingAt: 6,
        ramenAt: 12,
        ...TOPPING_READY,
        toppingEndsWithCard: true,
      },
      '1 more stamp unlocks free ramen. Topping still unused? It can go on the free ramen.',
    ],
  ])('%o → %s', (fields, expected) => {
    expect(nextText(makeCard(fields))).toBe(expected);
  });
});

describe('resetBanner (2f)', () => {
  it('is null without a reset date', () => {
    expect(resetBanner(makeCard({ stamps: 3 }))).toBeNull();
  });

  it('shows the date and the stamps, with the days from CONFIG', () => {
    expect(
      resetBanner(makeCard({ stamps: 3, resetsOn: '2027-01-07' })),
    ).toStrictEqual({
      title: 'Your card resets on Jan 7',
      text: 'Visit before then to keep your 3 stamps. Every visit restarts the 180 days.',
    });
    expect(
      resetBanner(
        makeCard({ stamps: 1, resetsOn: '2027-03-01', cardInactiveDays: 90 }),
      )?.text,
    ).toBe(
      'Visit before then to keep your 1 stamp. Every visit restarts the 90 days.',
    );
  });
});

describe('shortDate in Vancouver', () => {
  // Node reads the TZ variable when it changes, so this test runs as if
  // the phone were in BC (UTC-7). A date formatted in the phone's own time
  // zone would then come out one day early.
  const before = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/Vancouver';
  });
  afterAll(() => {
    process.env.TZ = before;
  });

  it.each([
    ['2027-01-07', 'Jan 7'],
    ['2027-03-01', 'Mar 1'], // west of UTC this would be "Feb 28" without timeZone UTC
    ['2026-12-31', 'Dec 31'],
  ])('shortDate(%s) → %s', (date, expected) => {
    expect(shortDate(date)).toBe(expected);
  });
});

describe('small helpers', () => {
  it('stamps()', () => {
    expect([0, 1, 2].map(stamps)).toStrictEqual([
      '0 stamps',
      '1 stamp',
      '2 stamps',
    ]);
  });

  it('warningLead: "a month" for 30 days, else the days', () => {
    expect([30, 14, 1].map(warningLead)).toStrictEqual([
      'a month',
      '14 days',
      '1 day',
    ]);
  });

  it('wasResetMessage uses the days from CONFIG', () => {
    expect(wasResetMessage(makeCard({ cardInactiveDays: 90 }))).toStrictEqual({
      title: 'Your card was reset',
      text: 'You hadn’t visited for 90 days, so your card started again from 0.',
    });
  });
});
