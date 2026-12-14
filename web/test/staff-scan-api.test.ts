// POST /staff/scan in the web app's API client (M9.3).
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  parseStaffCard,
  scanMemberQr,
  type StaffCard,
} from '../src/api';
import type { WebAppConfig } from '../src/config';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

const CARD: StaffCard = {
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
};

function answer(status: number, body: string) {
  return vi.fn(async () => new Response(body, { status }));
}

describe('scanMemberQr', () => {
  it('POSTs the scanned text and the branch, with the access token', async () => {
    const fetchFn = answer(200, JSON.stringify(CARD));
    await expect(
      scanMemberQr(
        CONFIG,
        'token-1',
        { token: 'rq1.abc', branchId: 'br2' },
        fetchFn,
      ),
    ).resolves.toStrictEqual(CARD);
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/staff/scan', {
      method: 'POST',
      headers: {
        authorization: 'Bearer token-1',
        'content-type': 'application/json',
      },
      body: '{"token":"rq1.abc","branchId":"br2"}',
      cache: 'no-store',
    });
  });

  it('sends only the two fields, even if given more', async () => {
    const fetchFn = answer(200, JSON.stringify(CARD));
    const request = { token: 't', branchId: 'br1', email: 'x@example.com' };
    await scanMemberQr(CONFIG, 'tok', request, fetchFn);
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.body).toBe('{"token":"t","branchId":"br1"}');
  });

  it.each<[number, string, string | undefined]>([
    [422, '{"error":"QR_EXPIRED"}', 'QR_EXPIRED'],
    [409, '{"error":"QR_ALREADY_USED"}', 'QR_ALREADY_USED'],
    [422, '{"error":"NOT_A_MEMBER_CARD"}', 'NOT_A_MEMBER_CARD'],
    [403, '{"error":"NOT_YOUR_BRANCH"}', 'NOT_YOUR_BRANCH'],
    [403, '{"message":"Forbidden"}', undefined],
    [401, '{"message":"Unauthorized"}', undefined],
  ])('a %i answer → ApiError with code %s', async (status, body, code) => {
    const error = await scanMemberQr(
      CONFIG,
      't',
      { token: 'x', branchId: 'br1' },
      answer(status, body),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
  });
});

describe('parseStaffCard', () => {
  it('accepts a good answer and returns only the known fields', () => {
    expect(parseStaffCard({ ...CARD, email: 'x@example.com' })).toStrictEqual(
      CARD,
    );
  });

  it('accepts no last visit (a new member)', () => {
    expect(parseStaffCard({ ...CARD, lastVisitOn: null }).lastVisitOn).toBe(
      null,
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['stamps', { stamps: -1 }],
    ['stamps', { stamps: 11 }], // more than ramenAt
    ['stamps', { stamps: 1.5 }],
    ['ramenAt', { ramenAt: 0 }],
    ['topping', { topping: 'GONE' }],
    ['visitedToday', { visitedToday: 'yes' }],
    ['lastVisitOn', { lastVisitOn: 'Dec 8' }],
    ['today', { today: undefined }],
    ['label', { label: '' }],
    ['wasReset', { wasReset: null }],
  ])('refuses a bad %s, naming the field only', (field, change) => {
    expect(() => parseStaffCard({ ...CARD, ...change })).toThrow(
      `POST /staff/scan answered bad fields: ${field}`,
    );
  });

  it('refuses something that is not an object', () => {
    expect(() => parseStaffCard(null)).toThrow(/bad fields/);
    expect(() => parseStaffCard('card')).toThrow(/bad fields/);
  });

  it('never puts values in the error (they are the member’s data)', () => {
    const error = (() => {
      try {
        parseStaffCard({ ...CARD, lastVisitOn: 'secret-value' });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).not.toContain('secret-value');
  });
});
