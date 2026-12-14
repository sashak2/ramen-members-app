// The scan's texts (M9.3): 8c refusals, camera messages, screen 5.
import { describe, expect, it } from 'vitest';
import { ApiError, type StaffCard } from '../../src/api';
import {
  CAMERA_MESSAGES,
  canRetrySameCode,
  lastVisitText,
  resetNote,
  rewardBoxes,
  scanErrorMessage,
  SCAN_MESSAGES,
  stampsLabel,
  visitBanner,
  type RewardBox,
} from '../../src/staff/scan-texts';

/** A staff card; tests change only what they test. */
function card(fields: Partial<StaffCard> = {}): StaffCard {
  return {
    today: '2026-12-14',
    label: '1st card',
    stamps: 4,
    toppingAt: 5,
    ramenAt: 10,
    topping: 'NOT_UNLOCKED',
    ramen: 'NOT_UNLOCKED',
    toppingEndsWithCard: false,
    visitedToday: false,
    freeRamenToday: false,
    lastVisitOn: '2026-12-08',
    wasReset: false,
    ...fields,
  };
}

describe('scanErrorMessage: what the tablet shows (8c)', () => {
  it.each<[string, ApiError, string, 'warn' | 'error']>([
    ['expired', new ApiError(422, 'QR_EXPIRED'), 'QR code expired', 'warn'],
    [
      'used',
      new ApiError(409, 'QR_ALREADY_USED'),
      'QR code already used',
      'warn',
    ],
    [
      'not ours',
      new ApiError(422, 'NOT_A_MEMBER_CARD'),
      'Not a member card',
      'warn',
    ],
    [
      'wrong branch',
      new ApiError(403, 'NOT_YOUR_BRANCH'),
      'Not set up for this branch',
      'error',
    ],
    [
      'no profile',
      new ApiError(403, 'NO_STAFF_PROFILE'),
      'Not set up yet',
      'error',
    ],
    [
      'a 400',
      new ApiError(400, 'BAD_REQUEST'),
      'Something went wrong',
      'error',
    ],
    [
      'a 500',
      new ApiError(500, 'SERVER_ERROR'),
      'Something went wrong',
      'error',
    ],
    ['no code', new ApiError(502), 'Something went wrong', 'error'],
  ])('%s', (_name, error, title, tone) => {
    const shown = scanErrorMessage(error, 'Branch 2');
    expect(shown.message.title).toBe(title);
    expect(shown.tone).toBe(tone);
  });

  it('names the tablet’s branch in "Not set up for this branch"', () => {
    expect(
      scanErrorMessage(new ApiError(403, 'NOT_YOUR_BRANCH'), 'Branch 2').message
        .text,
    ).toBe(
      'Your profile doesn’t include Branch 2. Ask the manager to add it, or change this tablet’s branch.',
    );
  });

  it('a failed network call (TypeError: Failed to fetch) → No connection', () => {
    expect(
      scanErrorMessage(new TypeError('Failed to fetch'), 'Branch 1'),
    ).toStrictEqual({ message: SCAN_MESSAGES.offline, tone: 'warn' });
  });

  it('a bad answer (our parser’s Error) → Something went wrong', () => {
    expect(
      scanErrorMessage(new Error('bad fields: stamps'), 'Branch 1'),
    ).toStrictEqual({ message: SCAN_MESSAGES.failed, tone: 'error' });
  });

  it('uses the design’s 8c texts', () => {
    expect(SCAN_MESSAGES.expired.text).toBe(
      'Codes change every 30 seconds. Ask the member to show their card again.',
    );
    expect(SCAN_MESSAGES.used.text).toBe(
      'This code was scanned before. Ask for the new code on their screen.',
    );
    expect(SCAN_MESSAGES.notMemberCard.text).toBe(
      'Scan the QR code on the member’s Card tab.',
    );
    expect(CAMERA_MESSAGES.denied.title).toBe('Camera is off');
  });
});

describe('canRetrySameCode: only when sending it again can help', () => {
  it.each<[string, unknown, boolean]>([
    ['no connection', new TypeError('Failed to fetch'), true],
    ['our server failed', new ApiError(500, 'SERVER_ERROR'), true],
    ['a gateway error', new ApiError(502), true],
    ['expired', new ApiError(422, 'QR_EXPIRED'), false],
    ['already used', new ApiError(409, 'QR_ALREADY_USED'), false],
    ['wrong branch', new ApiError(403, 'NOT_YOUR_BRANCH'), false],
    ['a bad answer', new Error('bad fields'), false],
  ])('%s → %s', (_name, error, expected) => {
    expect(canRetrySameCode(error)).toBe(expected);
  });
});

describe('screen 5 texts', () => {
  it.each<[string, Partial<StaffCard>, string | null]>([
    ['no visit today', {}, null],
    [
      'stamped today',
      { visitedToday: true, lastVisitOn: '2026-12-14' },
      'Already stamped today',
    ],
    [
      'free ramen today',
      { visitedToday: true, freeRamenToday: true, stamps: 0 },
      'Free ramen used today',
    ],
  ])('banner: %s', (_name, fields, title) => {
    expect(visitBanner(card(fields))?.title ?? null).toBe(title);
  });

  it('reset note only when the card was reset', () => {
    expect(resetNote(card())).toBeNull();
    expect(resetNote(card({ wasReset: true, stamps: 0 }))?.title).toBe(
      'Card was reset',
    );
  });

  it.each<[string | null, string]>([
    [null, 'No visits yet'],
    ['2026-12-14', 'Last visit: today'],
    ['2026-12-08', 'Last visit: Dec 8'],
    ['2025-12-31', 'Last visit: Dec 31'],
  ])('last visit %s → "%s"', (lastVisitOn, text) => {
    expect(lastVisitText(card({ lastVisitOn }))).toBe(text);
  });

  it('stamps for screen readers use CONFIG’s number', () => {
    expect(stampsLabel(card({ stamps: 6, ramenAt: 12 }))).toBe(
      '6 of 12 stamps',
    );
  });
});

describe('rewardBoxes: what screen 5 offers (ramen first)', () => {
  const titles = (boxes: RewardBox[]) =>
    boxes.map((b) => `${b.title}${b.nextVisit ? ' (next visit)' : ''}`);

  it.each<[string, Partial<StaffCard>, string[]]>([
    ['nothing unlocked', {}, []],
    ['topping used, ramen not yet', { topping: 'USED' }, []],
    [
      'topping unlocked today',
      { topping: 'NEXT_VISIT' },
      ['Free topping unlocked (next visit)'],
    ],
    ['topping ready', { topping: 'READY' }, ['Free topping ready']],
    [
      'ramen unlocked today, topping ready',
      { ramen: 'NEXT_VISIT', topping: 'READY' },
      ['Free ramen unlocked (next visit)', 'Free topping ready'],
    ],
    [
      'ramen ready, topping unused',
      { ramen: 'READY', topping: 'READY' },
      ['Free ramen ready', 'Free topping ready'],
    ],
    [
      'ramen ready, topping used',
      { ramen: 'READY', topping: 'USED' },
      ['Free ramen ready'],
    ],
    ['ramen used (new card)', { ramen: 'USED', topping: 'USED' }, []],
  ])('%s', (_name, fields, expected) => {
    expect(titles(rewardBoxes(card(fields)))).toStrictEqual(expected);
  });

  it.each<[string, Partial<StaffCard>, string]>([
    [
      'topping on its own',
      { topping: 'READY' },
      'Ask if they want it in this order. It doesn’t use up stamps.',
    ],
    [
      'topping while the ramen is ready: it goes on the ramen',
      { topping: 'READY', ramen: 'READY' },
      'Still unused: add it to the free ramen. It ends when the new card starts.',
    ],
    [
      'topping while the ramen was unlocked today',
      { topping: 'READY', ramen: 'NEXT_VISIT' },
      'Ask if they want it in this order. If not, it can go on the free ramen next visit.',
    ],
  ])('topping text: %s', (_name, fields, text) => {
    const topping = rewardBoxes(card(fields)).find((b) => b.kind === 'TOPPING');
    expect(topping?.text).toBe(text);
  });

  it('the ramen texts', () => {
    expect(rewardBoxes(card({ ramen: 'READY' }))[0].text).toBe(
      'Give one free bowl in this order. No stamp today, and a new card starts.',
    );
    expect(rewardBoxes(card({ ramen: 'NEXT_VISIT' }))[0].text).toBe(
      'Unlocked with today’s stamp. Tell the member it’s ready from their next visit.',
    );
  });
});
