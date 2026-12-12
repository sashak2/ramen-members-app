// The two real API functions, called the way API Gateway calls them.
import { describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../src/lib/handler';
import { SEED_CONFIG } from '../src/lib/seed-data';
import type { AppStore } from '../src/lib/store';
import { handler as realMemberHandler, memberRoutes } from '../src/member';
import { handler as staffApi } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';

// A fake store (no AWS needed). Its rules differ from the defaults on
// purpose: if the route ignored CONFIG and sent 5 and 10, the test would see it.
const fakeStore: AppStore = {
  getShopConfig: async () => ({ ...SEED_CONFIG, toppingAt: 6, ramenAt: 12 }),
  getBranch: async () => null,
  getCard: async () => null,
};
const memberApi = createApiHandler({
  fn: 'member-api',
  routes: memberRoutes(() => fakeStore),
  write: () => {}, // keep test output quiet
});

// 06:30 UTC on Dec 12 is 23:30 on Dec 11 in Vancouver (UTC-7 all year since 2026).
const NOW = new Date('2026-12-12T06:30:00Z');

/** A member API with a fake card store and a fixed clock; it keeps its log lines. */
function cardApi(getCard: AppStore['getCard']) {
  const lines: string[] = [];
  const asked: string[] = [];
  const api = createApiHandler({
    fn: 'member-api',
    routes: memberRoutes(
      () => ({
        ...fakeStore,
        getCard: async (userId) => {
          asked.push(userId);
          return getCard(userId);
        },
      }),
      () => NOW,
    ),
    write: (line) => lines.push(line),
  });
  return { api, lines, asked };
}

describe('member API', () => {
  it('GET /me/ping answers the caller id and two reward rules from CONFIG', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({
      ok: true,
      userId: MEMBER_ID,
      toppingAt: 6,
      ramenAt: 12,
    });
  });

  it('is open to staff too (staff can also be members)', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', staffClaims()));
    expect(result.statusCode).toBe(200);
  });

  it('answers 401 without a token', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', undefined));
    expect(result.statusCode).toBe(401);
  });

  it('answers 500 (not a crash) when CONFIG is broken', async () => {
    const broken = createApiHandler({
      fn: 'member-api',
      routes: memberRoutes(() => ({
        ...fakeStore,
        getShopConfig: async () => {
          throw new Error('CONFIG / RULES item is missing');
        },
      })),
      write: () => {},
    });
    const result = await broken(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(500);
  });

  it('the real handler loads without APP_TABLE, and answers 500 instead of crashing', async () => {
    delete process.env.APP_TABLE;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await realMemberHandler(
      fakeEvent('GET /me/ping', memberClaims()),
    );
    expect(result.statusCode).toBe(500);
    expect(JSON.stringify(log.mock.calls)).toContain('APP_TABLE is not set');
    log.mockRestore();
  });
});

describe('GET /me/card', () => {
  it("answers the caller's own card, worked out with CONFIG and the shop's date", async () => {
    const { api, asked } = cardApi(async () => ({
      cardNo: 1,
      stamps: 6,
      startedOn: '2026-11-01',
      lastVisitOn: '2026-12-11',
      topping: { status: 'READY', unlockedOn: '2026-12-11' },
    }));
    const result = await api(fakeEvent('GET /me/card', memberClaims()));

    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({ 'cache-control': 'no-store' });
    expect(asked).toStrictEqual([MEMBER_ID]);
    expect(bodyOf(result)).toStrictEqual({
      today: '2026-12-11', // Vancouver's date, not UTC's Dec 12
      cardNo: 1,
      label: '1st card',
      stamps: 6,
      toppingAt: 6,
      ramenAt: 12,
      topping: 'NEXT_VISIT', // unlocked "today" in Vancouver
      ramen: 'NOT_UNLOCKED',
      toppingEndsWithCard: false,
      newCardToday: false,
      resetsOn: null,
      wasReset: null,
    });
  });

  it('answers an empty 1st card for a new member (and writes nothing)', async () => {
    const { api } = cardApi(async () => null);
    const result = await api(fakeEvent('GET /me/card', memberClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toMatchObject({
      cardNo: 1,
      label: '1st card',
      stamps: 0,
      topping: 'NOT_UNLOCKED',
    });
  });

  it('logs numbers only (no email, no user id)', async () => {
    const { api, lines } = cardApi(async () => null);
    await api(fakeEvent('GET /me/card', memberClaims()));
    const line = lines.find((l) => l.includes('card read'));
    expect(line).toBeDefined();
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      hasCard: false,
      stamps: 0,
      wasReset: false,
      route: 'GET /me/card',
    });
    expect(lines.join('\n')).not.toContain(MEMBER_ID);
  });

  it('answers 500 (not a crash) when the card item is broken', async () => {
    const { api } = cardApi(async () => {
      throw new Error(
        'Invalid card: stamps must be a whole number of 0 or more',
      );
    });
    const result = await api(fakeEvent('GET /me/card', memberClaims()));
    expect(result.statusCode).toBe(500);
    expect(bodyOf(result)).toStrictEqual({ error: 'SERVER_ERROR' });
  });

  it('answers 401 without a token, and never reads a card', async () => {
    const { api, asked } = cardApi(async () => null);
    const result = await api(fakeEvent('GET /me/card', undefined));
    expect(result.statusCode).toBe(401);
    expect(asked).toHaveLength(0);
  });
});

describe('staff API', () => {
  it('GET /staff/ping works for staff', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', staffClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({
      ok: true,
      userId: STAFF_ID,
      staff: true,
    });
  });

  it('answers 403 for a member who is not staff', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', memberClaims()));
    expect(result.statusCode).toBe(403);
  });

  it('answers 401 without a token', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', undefined));
    expect(result.statusCode).toBe(401);
  });
});
