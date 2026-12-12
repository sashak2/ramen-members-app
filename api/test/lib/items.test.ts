import { describe, expect, it } from 'vitest';
import {
  isTimeZone,
  parseBranch,
  parseCard,
  parseShopConfig,
  type RawItem,
} from '../../src/lib/items';

// The CONFIG / RULES item as DynamoDB returns it (with its keys).
const CONFIG_ITEM: RawItem = {
  PK: 'CONFIG',
  SK: 'RULES',
  type: 'CONFIG',
  toppingAt: 5,
  ramenAt: 10,
  undoSeconds: 120,
  cardInactiveDays: 180,
  resetWarningDays: 30,
  logDays: 60,
  visitDays: 30,
  qrSeconds: 60,
  defaultTimeZone: 'America/Vancouver',
};

const BRANCH_ITEM: RawItem = {
  PK: 'BRANCH#br1',
  SK: 'PROFILE',
  type: 'BRANCH',
  branchId: 'br1',
  name: 'Branch 1',
  timeZone: 'America/Vancouver',
  active: true,
};

describe('parseShopConfig', () => {
  it('returns only the config fields (no PK, SK or type)', () => {
    expect(parseShopConfig(CONFIG_ITEM)).toStrictEqual({
      toppingAt: 5,
      ramenAt: 10,
      undoSeconds: 120,
      cardInactiveDays: 180,
      resetWarningDays: 30,
      logDays: 60,
      visitDays: 30,
      qrSeconds: 60,
      defaultTimeZone: 'America/Vancouver',
    });
  });

  it('throws a clear error when the item is missing', () => {
    expect(() => parseShopConfig(undefined)).toThrow('item is missing');
  });

  // Each row changes ONE field, so each row tests one check (M3 lesson 3).
  it.each([
    [
      'a number stored as text',
      { toppingAt: '5' },
      'toppingAt must be a whole number',
    ],
    ['a fraction', { ramenAt: 9.5 }, 'ramenAt must be a whole number'],
    ['zero', { undoSeconds: 0 }, 'undoSeconds must be a whole number'],
    [
      'a missing field',
      { resetWarningDays: undefined },
      'resetWarningDays must be',
    ],
    ['missing logDays', { logDays: undefined }, 'logDays must be'],
    ['missing visitDays', { visitDays: undefined }, 'visitDays must be'],
    ['missing qrSeconds', { qrSeconds: undefined }, 'qrSeconds must be'],
    [
      'an unknown time zone',
      { defaultTimeZone: 'Pacific/Nowhere' },
      'defaultTimeZone is not a known time zone',
    ],
    [
      'an empty time zone',
      { defaultTimeZone: '' },
      'defaultTimeZone must be text',
    ],
    [
      'topping not before ramen (M3 rule)',
      { toppingAt: 10 },
      'toppingAt must be smaller than ramenAt',
    ],
    [
      'warning too long (M3 rule)',
      { resetWarningDays: 180 },
      'resetWarningDays must be smaller',
    ],
  ])('rejects %s', (_name, change, message) => {
    expect(() => parseShopConfig({ ...CONFIG_ITEM, ...change })).toThrow(
      message,
    );
  });

  it('lists every problem in one message', () => {
    expect(() =>
      parseShopConfig({ ...CONFIG_ITEM, logDays: -1, qrSeconds: 'x' }),
    ).toThrow(/logDays.*; qrSeconds/);
  });
});

describe('parseBranch', () => {
  it('returns the branch fields', () => {
    expect(parseBranch(BRANCH_ITEM)).toStrictEqual({
      branchId: 'br1',
      name: 'Branch 1',
      timeZone: 'America/Vancouver',
      active: true,
    });
  });

  it.each([
    ['no name', { name: undefined }, 'name must be text'],
    ['a blank name', { name: '  ' }, 'name must be text'],
    ['active as text', { active: 'true' }, 'active must be true or false'],
    [
      'a fixed offset instead of a zone name',
      { timeZone: 'UTC-7' },
      'timeZone is not a known time zone',
    ],
    ['a bad branch id', { branchId: 'Br 1' }, 'Invalid branchId'],
  ])('rejects %s', (_name, change, message) => {
    expect(() => parseBranch({ ...BRANCH_ITEM, ...change })).toThrow(message);
  });
});

describe('isTimeZone', () => {
  it.each([
    ['America/Vancouver', true],
    ['America/Toronto', true],
    ['UTC', true],
    ['Vancouver', false],
    ['UTC-7', false],
  ])('%s → %s', (name, expected) => {
    expect(isTimeZone(name)).toBe(expected);
  });
});

// A member's card items as a Query returns them (with their keys).
const PK = 'MEMBER#01JF0000000000000000000001';
const CARD_ITEM: RawItem = {
  PK,
  SK: 'CARD',
  type: 'CARD',
  cardNo: 2,
  stamps: 6,
  version: 8,
  startedOn: '2026-11-01',
  lastVisitOn: '2026-12-10',
};
const TOPPING_ITEM: RawItem = {
  PK,
  SK: 'CARD#REWARD#TOPPING',
  type: 'REWARD',
  status: 'USED',
  unlockedOn: '2026-12-01',
  usedOn: '2026-12-05',
  usedAt: '2026-12-05T20:01:02.000Z',
  usedBy: '01JF0000000000000000000002',
  usedBranchId: 'br1',
  eventId: '01JF0000000000000000000003',
};
const RAMEN_ITEM: RawItem = {
  PK,
  SK: 'CARD#REWARD#RAMEN',
  type: 'REWARD',
  status: 'READY',
  unlockedOn: '2026-12-10',
};

describe('parseCard', () => {
  it('returns only the card fields, with both rewards', () => {
    expect(parseCard([CARD_ITEM, TOPPING_ITEM, RAMEN_ITEM])).toStrictEqual({
      cardNo: 2,
      stamps: 6,
      startedOn: '2026-11-01',
      lastVisitOn: '2026-12-10',
      topping: {
        status: 'USED',
        unlockedOn: '2026-12-01',
        usedOn: '2026-12-05',
      },
      ramen: { status: 'READY', unlockedOn: '2026-12-10' },
    });
  });

  it('works in any order', () => {
    expect(parseCard([RAMEN_ITEM, CARD_ITEM])).toMatchObject({
      cardNo: 2,
      ramen: { status: 'READY' },
    });
  });

  it('answers null when there is no card yet', () => {
    expect(parseCard([])).toBeNull();
  });

  it('leaves out lastVisitOn when the card has none (not even as undefined)', () => {
    const neverUsed = { ...CARD_ITEM };
    delete neverUsed.lastVisitOn;
    const card = parseCard([{ ...neverUsed, stamps: 0 }]);
    expect(card).toStrictEqual({
      cardNo: 2,
      stamps: 0,
      startedOn: '2026-11-01',
    });
    expect(card && 'lastVisitOn' in card).toBe(false);
  });

  it("ignores an older card's rewards (unlocked before this card started)", () => {
    // The day of a free ramen: the new card started today, the old reward
    // items are still there for 2 minutes (for Undo).
    const newCard = {
      ...CARD_ITEM,
      cardNo: 3,
      stamps: 0,
      startedOn: '2026-12-11',
      lastVisitOn: '2026-12-11',
    };
    const oldRamen = { ...RAMEN_ITEM, status: 'USED', usedOn: '2026-12-11' };
    expect(parseCard([newCard, TOPPING_ITEM, oldRamen])).toStrictEqual({
      cardNo: 3,
      stamps: 0,
      startedOn: '2026-12-11',
      lastVisitOn: '2026-12-11',
    });
  });

  it('keeps a reward unlocked on the day the card started', () => {
    const card = parseCard([
      { ...CARD_ITEM, startedOn: '2026-12-10' },
      RAMEN_ITEM, // unlockedOn 2026-12-10
    ]);
    expect(card?.ramen).toStrictEqual({
      status: 'READY',
      unlockedOn: '2026-12-10',
    });
  });

  it('ignores other CARD… items (e.g. the old card kept for Undo)', () => {
    const card = parseCard([
      CARD_ITEM,
      { PK, SK: 'CARD#PREVIOUS', cardNo: 1, stamps: 10 },
    ]);
    expect(card).toMatchObject({ cardNo: 2, stamps: 6 });
  });

  it('throws when there are rewards but no CARD item (broken data)', () => {
    expect(() => parseCard([RAMEN_ITEM])).toThrow(
      'reward items without a CARD item',
    );
  });

  // Each row breaks ONE field, so each check is tested on its own.
  it.each<[string, RawItem[], string]>([
    [
      'cardNo 0',
      [{ ...CARD_ITEM, cardNo: 0 }],
      'cardNo must be a whole number of 1 or more',
    ],
    [
      'stamps as text',
      [{ ...CARD_ITEM, stamps: '6' }],
      'stamps must be a whole number of 0 or more',
    ],
    [
      'negative stamps',
      [{ ...CARD_ITEM, stamps: -1 }],
      'stamps must be a whole number of 0 or more',
    ],
    [
      'half a stamp',
      [{ ...CARD_ITEM, stamps: 1.5 }],
      'stamps must be a whole number of 0 or more',
    ],
    [
      'no startedOn',
      [{ ...CARD_ITEM, startedOn: undefined }],
      'startedOn must be a date',
    ],
    [
      'not a real day',
      [{ ...CARD_ITEM, lastVisitOn: '2026-02-30' }],
      'lastVisitOn must be a date',
    ],
    [
      'a time, not a date',
      [{ ...CARD_ITEM, lastVisitOn: '2026-12-10T10:00' }],
      'lastVisitOn must be a date',
    ],
    [
      'unknown status',
      [CARD_ITEM, { ...RAMEN_ITEM, status: 'ready' }],
      'status must be one of READY, USED',
    ],
    [
      'no unlockedOn',
      [CARD_ITEM, { ...RAMEN_ITEM, unlockedOn: undefined }],
      'unlockedOn must be a date',
    ],
    [
      'bad usedOn',
      [CARD_ITEM, { ...TOPPING_ITEM, usedOn: 5 }],
      'usedOn must be a date',
    ],
  ])('throws for %s', (_name, items, message) => {
    expect(() => parseCard(items)).toThrow(message);
  });

  it('lists every problem in one error', () => {
    expect(() =>
      parseCard([{ ...CARD_ITEM, cardNo: 'x', stamps: 'y' }]),
    ).toThrow(
      'Invalid card: cardNo must be a whole number of 1 or more; stamps must be a whole number of 0 or more',
    );
  });
});
