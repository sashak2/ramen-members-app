import { describe, expect, it } from 'vitest';
import {
  isTimeZone,
  parseBranch,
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
