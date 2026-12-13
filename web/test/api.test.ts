import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getMyCard,
  getMyQr,
  isSessionEnded,
  parseCard,
  parseQr,
} from '../src/api';
import { maskEmail, SignInError } from '../src/auth/sign-in';
import type { WebAppConfig } from '../src/config';
import { makeCard, makeQr } from './card-fixture';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

function answer(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('getMyCard', () => {
  it('calls GET /me/card with the access token as a Bearer token', async () => {
    const fetchFn = answer(200, makeCard({ stamps: 3 }));
    await expect(
      getMyCard(CONFIG, 'token-123', fetchFn),
    ).resolves.toStrictEqual(makeCard({ stamps: 3 }));
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/card', {
      headers: { authorization: 'Bearer token-123' },
      cache: 'no-store',
    });
  });

  it('throws an ApiError with the status when the API refuses', async () => {
    const error = await getMyCard(CONFIG, 't', answer(401, {})).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });
});

describe('parseCard', () => {
  it('keeps only the known fields', () => {
    expect(parseCard({ ...makeCard(), extra: 'x' })).toStrictEqual(makeCard());
  });

  it('accepts a reset card and a reset date', () => {
    const card = makeCard({
      resetsOn: '2027-01-07',
      wasReset: { stamps: 6, rewards: ['TOPPING', 'RAMEN'] },
    });
    expect(parseCard(card)).toStrictEqual(card);
  });

  // Each row breaks ONE field.
  it.each<[string, unknown, string]>([
    ['not an object', 'hello', 'today'],
    ['null', null, 'today'],
    ['stamps as text', { ...makeCard(), stamps: '3' }, 'stamps'],
    ['negative stamps', { ...makeCard(), stamps: -1 }, 'stamps'],
    ['more stamps than the card has', { ...makeCard(), stamps: 11 }, 'stamps'],
    ['cardNo 0', { ...makeCard(), cardNo: 0 }, 'cardNo'],
    ['ramenAt missing', { ...makeCard(), ramenAt: undefined }, 'ramenAt'],
    [
      'cardInactiveDays 0',
      { ...makeCard(), cardInactiveDays: 0 },
      'cardInactiveDays',
    ],
    [
      'resetWarningDays half',
      { ...makeCard(), resetWarningDays: 1.5 },
      'resetWarningDays',
    ],
    ['empty label', { ...makeCard(), label: '' }, 'label'],
    ['unknown reward state', { ...makeCard(), topping: 'ready' }, 'topping'],
    ['ramen missing', { ...makeCard(), ramen: undefined }, 'ramen'],
    [
      'yes/no as text',
      { ...makeCard(), newCardToday: 'false' },
      'newCardToday',
    ],
    [
      'toppingEndsWithCard missing',
      { ...makeCard(), toppingEndsWithCard: undefined },
      'toppingEndsWithCard',
    ],
    ['today not a date', { ...makeCard(), today: 'Dec 11' }, 'today'],
    ['resetsOn not a date', { ...makeCard(), resetsOn: 'Jan 7' }, 'resetsOn'],
    [
      'resetsOn missing (not null)',
      { ...makeCard(), resetsOn: undefined },
      'resetsOn',
    ],
    [
      'wasReset without stamps',
      { ...makeCard(), wasReset: { rewards: [] } },
      'wasReset',
    ],
    [
      'wasReset unknown reward',
      { ...makeCard(), wasReset: { stamps: 1, rewards: ['SOUP'] } },
      'wasReset',
    ],
    [
      'wasReset missing (not null)',
      { ...makeCard(), wasReset: undefined },
      'wasReset',
    ],
  ])('throws for %s', (_name, body, field) => {
    expect(() => parseCard(body)).toThrow(`bad fields: ${field}`);
  });

  it('names the fields, never their values', () => {
    expect(() =>
      parseCard({ ...makeCard(), label: 42, topping: 'secret-value' }),
    ).toThrow(/^GET \/me\/card answered bad fields: label, topping$/);
  });
});

describe('maskEmail', () => {
  it.each([
    ['member@example.com', 'm•••@example.com'],
    ['me+member1@example.com', 'm•••@example.com'],
    ['a@b.ca', 'a•••@b.ca'],
    ['no-at-sign', '•••'],
    ['@example.com', '•••'],
  ])('%s → %s', (input, expected) => {
    expect(maskEmail(input)).toBe(expected);
  });
});

describe('getMyQr', () => {
  it('calls GET /me/qr with the access token and keeps token + refreshSeconds', async () => {
    const fetchFn = answer(200, makeQr(1, 30));
    await expect(getMyQr(CONFIG, 'token-123', fetchFn)).resolves.toStrictEqual({
      token: makeQr(1).token,
      refreshSeconds: 30,
    });
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/qr', {
      headers: { authorization: 'Bearer token-123' },
      cache: 'no-store',
    });
  });

  it('throws ApiError with the status on an error answer', async () => {
    await expect(
      getMyQr(CONFIG, 't', answer(500, { error: 'SERVER_ERROR' })),
    ).rejects.toStrictEqual(new ApiError(500));
  });
});

describe('parseQr', () => {
  const good = makeQr(1, 30);

  it.each([1, 30, 150])('accepts refreshSeconds %s', (refreshSeconds) => {
    expect(parseQr({ ...good, refreshSeconds }).refreshSeconds).toBe(
      refreshSeconds,
    );
  });

  it.each([
    ['refreshSeconds 0', { ...good, refreshSeconds: 0 }, 'refreshSeconds'],
    ['refreshSeconds 151', { ...good, refreshSeconds: 151 }, 'refreshSeconds'],
    ['refreshSeconds 1.5', { ...good, refreshSeconds: 1.5 }, 'refreshSeconds'],
    [
      'refreshSeconds as text',
      { ...good, refreshSeconds: '30' },
      'refreshSeconds',
    ],
    ['no token', { refreshSeconds: 30 }, 'token'],
    ['a web address', { ...good, token: 'https://evil.example/' }, 'token'],
    [
      'another version',
      { ...good, token: good.token.replace('rq1.', 'rq2.') },
      'token',
    ],
    ['a space inside', { ...good, token: `${good.token} x` }, 'token'],
    ['too long', { ...good, token: `rq1.${'A'.repeat(197)}` }, 'token'],
    ['not an object', 'rq1.abc', 'token, refreshSeconds'],
  ])('refuses %s, naming the field only', (_name, body, fields) => {
    expect(() => parseQr(body)).toThrow(
      `GET /me/qr answered bad fields: ${fields}`,
    );
  });

  it('never puts the token in the error', () => {
    const bad = { ...good, refreshSeconds: 0 };
    expect(() => parseQr(bad)).not.toThrow('rq1.');
  });
});

describe('isSessionEnded', () => {
  it.each([
    ['a 401', new ApiError(401), true],
    ['no token any more', new SignInError('SIGNED_OUT', 'x'), true],
    ['a 403', new ApiError(403), false],
    ['a 500', new ApiError(500), false],
    ['another sign-in error', new SignInError('UNEXPECTED_STEP', 'x'), false],
    ['a network error', new TypeError('Failed to fetch'), false],
  ])('%s → %s', (_name, error, ended) => {
    expect(isSessionEnded(error)).toBe(ended);
  });
});
