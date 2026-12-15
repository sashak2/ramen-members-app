// POST /staff/scan in the web app's API client (M9.3).
import { describe, expect, it, vi } from 'vitest';
import {
  addStamp,
  ApiError,
  parseStaffCard,
  parseStampAnswer,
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
  visit: null,
};
// M10.4: the scan answer also has the scan id (the code's random token id).
const SCANNED = { ...CARD, scanId: 'AbCd_EfGh-IjKlMn' };

function answer(status: number, body: string) {
  return vi.fn(async () => new Response(body, { status }));
}

describe('scanMemberQr', () => {
  it('POSTs the scanned text and the branch, with the access token', async () => {
    const fetchFn = answer(200, JSON.stringify(SCANNED));
    await expect(
      scanMemberQr(
        CONFIG,
        'token-1',
        { token: 'rq1.abc', branchId: 'br2' },
        fetchFn,
      ),
    ).resolves.toStrictEqual(SCANNED);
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
    const fetchFn = answer(200, JSON.stringify(SCANNED));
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

describe('scanMemberQr: the scan id (M10.4)', () => {
  it.each([
    ['missing', undefined],
    ['too short', 'AbCd'],
    ['with #', 'AbCd#EfGh-IjKlMn'],
  ])(
    'refuses a scan id that is %s, naming the field only',
    async (_n, scanId) => {
      const fetchFn = answer(200, JSON.stringify({ ...CARD, scanId }));
      await expect(
        scanMemberQr(CONFIG, 't', { token: 'x', branchId: 'br1' }, fetchFn),
      ).rejects.toThrow('POST /staff/scan answered bad fields: scanId');
    },
  );
});

describe('parseStaffCard: today’s visit for 5b (M10.4)', () => {
  const visit = { time: '12:41', staffName: 'Ken', byYou: false };

  it('reads it; missing or null means none', () => {
    expect(parseStaffCard({ ...CARD, visit }).visit).toStrictEqual(visit);
    expect(parseStaffCard({ ...CARD, visit: null }).visit).toBeNull();
    const noVisit: Record<string, unknown> = { ...CARD };
    delete noVisit.visit;
    expect(parseStaffCard(noVisit).visit).toBeNull();
  });

  it('accepts no staff name (unknown)', () => {
    const v = { ...visit, staffName: null };
    expect(parseStaffCard({ ...CARD, visit: v }).visit).toStrictEqual(v);
  });

  it.each<[string, unknown]>([
    ['a time like 24:00', { ...visit, time: '24:00' }],
    ['a time like 9:41', { ...visit, time: '9:41' }],
    ['an empty name', { ...visit, staffName: '' }],
    ['byYou as text', { ...visit, byYou: 'yes' }],
    ['a text', 'at noon'],
  ])('refuses %s', (_n, bad) => {
    expect(() => parseStaffCard({ ...CARD, visit: bad })).toThrow(
      'POST /staff/scan answered bad fields: visit',
    );
  });
});

describe('addStamp (M10.4)', () => {
  const request = {
    scanId: 'AbCd_EfGh-IjKlMn',
    branchId: 'br1',
    stampId: '01JFSTAMP00000000000000001',
  };
  const ANSWER = {
    card: { ...CARD, stamps: 5, topping: 'NEXT_VISIT' },
    unlocked: 'TOPPING',
  };

  it('POSTs the scan id, the branch and the stamp id, with the access token', async () => {
    const fetchFn = answer(200, JSON.stringify(ANSWER));
    await expect(
      addStamp(CONFIG, 'token-1', request, fetchFn),
    ).resolves.toStrictEqual(ANSWER);
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.example.com/staff/stamp',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer token-1',
          'content-type': 'application/json',
        },
        body: JSON.stringify(request),
        cache: 'no-store',
      },
    );
  });

  it('sends only the three fields, never a member id', async () => {
    const fetchFn = answer(200, JSON.stringify(ANSWER));
    await addStamp(
      CONFIG,
      't',
      { ...request, memberId: '01JEMEMBER0000000000000000' } as typeof request,
      fetchFn,
    );
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(Object.keys(JSON.parse(init.body as string))).toStrictEqual([
      'scanId',
      'branchId',
      'stampId',
    ]);
  });

  it.each<[number, string, string]>([
    [422, '{"error":"SCAN_EXPIRED"}', 'SCAN_EXPIRED'],
    [409, '{"error":"ALREADY_VISITED_TODAY"}', 'ALREADY_VISITED_TODAY'],
    [409, '{"error":"CARD_FULL"}', 'CARD_FULL'],
  ])('a %i answer → ApiError with code %s', async (status, body, code) => {
    const error = await addStamp(
      CONFIG,
      't',
      request,
      answer(status, body),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
  });
});

describe('parseStampAnswer', () => {
  it('accepts no reward', () => {
    expect(parseStampAnswer({ card: CARD, unlocked: null })).toStrictEqual({
      card: CARD,
      unlocked: null,
    });
  });

  it.each([undefined, 'BOWL', 5])('refuses unlocked = %s', (unlocked) => {
    expect(() => parseStampAnswer({ card: CARD, unlocked })).toThrow(
      'POST /staff/stamp answered bad fields: unlocked',
    );
  });

  it('names its own route when the card is bad', () => {
    expect(() =>
      parseStampAnswer({ card: { ...CARD, stamps: -1 }, unlocked: null }),
    ).toThrow('POST /staff/stamp answered bad fields: stamps');
  });
});
