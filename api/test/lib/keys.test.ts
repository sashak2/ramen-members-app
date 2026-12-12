import { describe, expect, it } from 'vitest';
import {
  branchKey,
  cardKey,
  CONFIG_KEY,
  logKey,
  memberPk,
  qrGuardKey,
  rewardKey,
  staffKey,
  visitKey,
} from '../../src/lib/keys';

const USER = '01JF0000000000000000000001';
const EVENT = '01JF00000000000000000000EV';

describe('key builders (data model v1)', () => {
  it.each([
    ['card', cardKey(USER), `MEMBER#${USER}`, 'CARD'],
    [
      'topping',
      rewardKey(USER, 'TOPPING'),
      `MEMBER#${USER}`,
      'CARD#REWARD#TOPPING',
    ],
    ['ramen', rewardKey(USER, 'RAMEN'), `MEMBER#${USER}`, 'CARD#REWARD#RAMEN'],
    [
      'visit',
      visitKey(USER, '2026-12-09'),
      `MEMBER#${USER}`,
      'VISIT#2026-12-09',
    ],
    ['staff', staffKey(USER), `STAFF#${USER}`, 'PROFILE'],
    ['branch', branchKey('br1'), 'BRANCH#br1', 'PROFILE'],
    ['config', CONFIG_KEY, 'CONFIG', 'RULES'],
    ['QR guard', qrGuardKey('AQIDBAUGBwgJCgsM'), 'QR#AQIDBAUGBwgJCgsM', 'QR'],
    [
      'log row',
      logKey('2026-12-09', new Date('2026-12-10T03:55:54.123Z'), EVENT),
      'DAY#2026-12-09',
      `2026-12-10T03:55:54.123Z#${EVENT}`,
    ],
  ])('%s', (_name, key, pk, sk) => {
    expect(key).toStrictEqual({ PK: pk, SK: sk });
  });

  it('card and rewards share the CARD prefix (one Query loads all three)', () => {
    for (const key of [rewardKey(USER, 'TOPPING'), rewardKey(USER, 'RAMEN')]) {
      expect(key.SK.startsWith(cardKey(USER).SK)).toBe(true);
    }
  });

  it.each([
    ['empty', ''],
    ['too short', '01JF'],
    ['a "#" that would point at another item', `${USER.slice(0, 21)}#CARD`],
    ['lower case', USER.toLowerCase()],
    ['the letter U (not in ULIDs)', 'U'.repeat(26)],
  ])('rejects a userId that is %s', (_name, userId) => {
    expect(() => memberPk(userId)).toThrow('Invalid userId');
    expect(() => staffKey(userId)).toThrow('Invalid userId');
  });

  it.each([
    ['empty', ''],
    ['with "#"', 'br1#X'],
    ['upper case', 'BR1'],
    ['with a space', 'br 1'],
    ['too long', 'b'.repeat(21)],
  ])('rejects a branchId that is %s', (_name, branchId) => {
    expect(() => branchKey(branchId)).toThrow('Invalid branchId');
  });

  it.each(['2026-02-30', '2026-12-9', 'today'])(
    'rejects the date %s',
    (date) => {
      expect(() => visitKey(USER, date)).toThrow('Invalid date');
      expect(() => logKey(date, new Date(), EVENT)).toThrow('Invalid date');
    },
  );

  it('rejects a log row without a proper event id', () => {
    expect(() => logKey('2026-12-09', new Date(), 'abc')).toThrow(
      'Invalid eventId',
    );
  });

  it.each([
    ['empty', ''],
    ['too short', 'AQIDBAUGBwgJCgs'],
    ['too long', 'AQIDBAUGBwgJCgsMA'],
    ['with "#"', 'AQIDBAUGBwgJCg#M'],
    ['with "=" padding', 'AQIDBAUGBwgJCg=='],
  ])('rejects a QR token id that is %s', (_name, tokenId) => {
    expect(() => qrGuardKey(tokenId)).toThrow('Invalid QR token id');
  });
});
