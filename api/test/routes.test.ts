// The two real API functions, called the way API Gateway calls them.
import { describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../src/lib/handler';
import {
  qrKeyFromSecret,
  verifyQrToken,
  type QrKey,
} from '../src/lib/qr-token';
import { SEED_CONFIG } from '../src/lib/seed-data';
import type { AppStore } from '../src/lib/store';
import { handler as realMemberHandler, memberRoutes } from '../src/member';
import type { Branch, StaffProfile } from '../src/lib/items';
import { handler as staffApi, staffRoutes } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';
import { STAMP_METHODS_NOT_USED } from './lib/not-used';

// A fake store (no AWS needed). Its rules differ from the defaults on
// purpose: if the route ignored CONFIG and sent 5 and 10, the test would see it.
const fakeStore: AppStore = {
  getShopConfig: async () => ({ ...SEED_CONFIG, toppingAt: 6, ramenAt: 12 }),
  getBranch: async () => null,
  getCard: async () => null,
  getStaffProfile: async () => null,
  claimQrToken: async () => true,
  ...STAMP_METHODS_NOT_USED,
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
  it('has no GET /me/ping any more (removed in M6.3): 404', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(404);
  });

  it('is open to staff too (staff can also be members)', async () => {
    const result = await memberApi(fakeEvent('GET /me/card', staffClaims()));
    expect(result.statusCode).toBe(200);
  });

  it('answers 401 without a token', async () => {
    const result = await memberApi(fakeEvent('GET /me/card', undefined));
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
    const result = await broken(fakeEvent('GET /me/card', memberClaims()));
    expect(result.statusCode).toBe(500);
  });

  it('the real handler loads without APP_TABLE, and answers 500 instead of crashing', async () => {
    delete process.env.APP_TABLE;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await realMemberHandler(
      fakeEvent('GET /me/card', memberClaims()),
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
      cardInactiveDays: 180,
      resetWarningDays: 30,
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

describe('GET /me/qr', () => {
  const KEY = qrKeyFromSecret('test-only-qr-key-0123456789abcdefghijklmn');

  /**
   * A member API whose CONFIG says qrSeconds = 75 (not the default 60, and
   * odd, so rounding half of it down (37) or up (38) gives different answers).
   */
  function qrApi(
    getQrKey: () => Promise<QrKey> = async () => KEY,
    qrSeconds = 75,
  ) {
    const lines: string[] = [];
    let keyReads = 0;
    const api = createApiHandler({
      fn: 'member-api',
      routes: memberRoutes(
        () => ({
          ...fakeStore,
          getShopConfig: async () => ({ ...SEED_CONFIG, qrSeconds }),
        }),
        () => NOW,
        () => {
          keyReads += 1;
          return getQrKey();
        },
      ),
      write: (line) => lines.push(line),
    });
    return { api, lines, keyReads: () => keyReads };
  }

  it("answers a signed token for the caller, valid for CONFIG's qrSeconds", async () => {
    const { api } = qrApi();
    const result = await api(fakeEvent('GET /me/qr', memberClaims()));

    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({ 'cache-control': 'no-store' });
    const body = bodyOf(result) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toStrictEqual([
      'expiresAt',
      'refreshSeconds',
      'token',
    ]);
    // 06:30:00 UTC + 75 s, from the server's clock.
    expect(body.expiresAt).toBe('2026-12-12T06:31:15.000Z');
    expect(body.refreshSeconds).toBe(37); // half of 75, rounded down
    // The staff side (M9) will accept it, for THIS member.
    expect(verifyQrToken(body.token, KEY, NOW)).toMatchObject({
      ok: true,
      memberId: MEMBER_ID,
    });
  });

  it("a token for staff carries the staff member's own id", async () => {
    const { api } = qrApi();
    const result = await api(fakeEvent('GET /me/qr', staffClaims()));
    const { token } = bodyOf(result) as { token: string };
    expect(verifyQrToken(token, KEY, NOW)).toMatchObject({
      memberId: STAFF_ID,
    });
  });

  it('gives a different token on every call', async () => {
    const { api } = qrApi();
    const tokens = new Set<unknown>();
    for (let i = 0; i < 3; i += 1) {
      const result = await api(fakeEvent('GET /me/qr', memberClaims()));
      tokens.add((bodyOf(result) as { token: unknown }).token);
    }
    expect(tokens.size).toBe(3);
  });

  it('logs no token, no token id and no member id', async () => {
    const { api, lines } = qrApi();
    const result = await api(fakeEvent('GET /me/qr', memberClaims()));
    const { token } = bodyOf(result) as { token: string };
    const tokenId = token.split('.')[3];

    const line = lines.find((l) => l.includes('qr issued'));
    // Named validSeconds: a field name containing "qr" is always
    // [redacted] by the safe logger, even a harmless number.
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      validSeconds: 75,
      route: 'GET /me/qr',
    });
    const all = lines.join('\n');
    expect(all).not.toContain('rq1.');
    expect(all).not.toContain(tokenId);
    expect(all).not.toContain(MEMBER_ID);
  });

  it('refreshes after at least 1 second, even if qrSeconds is 1', async () => {
    const { api } = qrApi(async () => KEY, 1);
    const result = await api(fakeEvent('GET /me/qr', memberClaims()));
    expect(bodyOf(result)).toMatchObject({ refreshSeconds: 1 });
  });

  it('answers 401 without a token, and never reads the key', async () => {
    const { api, keyReads } = qrApi();
    const result = await api(fakeEvent('GET /me/qr', undefined));
    expect(result.statusCode).toBe(401);
    expect(keyReads()).toBe(0);
  });

  it('answers 500 when the key cannot be read (no secret in the answer)', async () => {
    const { api, lines } = qrApi(async () => {
      throw new Error('AccessDeniedException: not allowed');
    });
    const result = await api(fakeEvent('GET /me/qr', memberClaims()));
    expect(result.statusCode).toBe(500);
    expect(bodyOf(result)).toStrictEqual({ error: 'SERVER_ERROR' });
    expect(lines.join('\n')).toContain('route failed');
  });

  it('answers 500 when CONFIG has an impossible qrSeconds', async () => {
    const api = createApiHandler({
      fn: 'member-api',
      routes: memberRoutes(
        () => ({
          ...fakeStore,
          getShopConfig: async () => ({ ...SEED_CONFIG, qrSeconds: 6000 }),
        }),
        () => NOW,
        async () => KEY,
      ),
      write: () => {},
    });
    const result = await api(fakeEvent('GET /me/qr', memberClaims()));
    expect(result.statusCode).toBe(500);
  });

  it('the real handler answers 500 (not a crash) without its settings', async () => {
    delete process.env.APP_TABLE;
    delete process.env.QR_KEY_SECRET_ARN;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await realMemberHandler(
      fakeEvent('GET /me/qr', memberClaims()),
    );
    expect(result.statusCode).toBe(500);
    log.mockRestore();
  });
});

describe('staff API (the real handler)', () => {
  it('answers 403 FORBIDDEN for a member who is not staff', async () => {
    const result = await staffApi(fakeEvent('GET /staff/me', memberClaims()));
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'FORBIDDEN' });
  });

  it('answers 401 without a token', async () => {
    const result = await staffApi(fakeEvent('GET /staff/me', undefined));
    expect(result.statusCode).toBe(401);
  });

  it('has no GET /staff/ping any more (replaced in M8.2): 404', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', staffClaims()));
    expect(result.statusCode).toBe(404);
  });

  it('answers 500 (not a crash) without its settings', async () => {
    delete process.env.APP_TABLE;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await staffApi(fakeEvent('GET /staff/me', staffClaims()));
    expect(result.statusCode).toBe(500);
    log.mockRestore();
  });
});

describe('GET /staff/me (M8.2)', () => {
  const BRANCHES: Record<string, Branch> = {
    br1: {
      branchId: 'br1',
      name: 'Branch 1',
      timeZone: 'America/Vancouver',
      active: true,
    },
    br2: {
      branchId: 'br2',
      name: 'Branch 2',
      timeZone: 'America/Toronto',
      active: true,
    },
    br9: {
      branchId: 'br9',
      name: 'Branch 9',
      timeZone: 'America/Vancouver',
      active: false,
    },
  };

  /** A staff API with a fake profile + branches; it keeps what it was asked and logged. */
  function meApi(profile: StaffProfile | null) {
    const lines: string[] = [];
    const askedProfile: string[] = [];
    const askedBranches: string[] = [];
    const api = createApiHandler({
      fn: 'staff-api',
      requireGroup: 'staff',
      routes: staffRoutes(() => ({
        ...fakeStore,
        getStaffProfile: async (userId) => {
          askedProfile.push(userId);
          return profile;
        },
        getBranch: async (branchId) => {
          askedBranches.push(branchId);
          return BRANCHES[branchId] ?? null;
        },
      })),
      write: (line) => lines.push(line),
    });
    return { api, lines, askedProfile, askedBranches };
  }

  it("answers the caller's first name and open branches", async () => {
    const { api, askedProfile } = meApi({
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
    const result = await api(fakeEvent('GET /staff/me', staffClaims()));
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['cache-control']).toBe('no-store');
    expect(bodyOf(result)).toStrictEqual({
      displayName: 'Aki',
      branches: [
        { branchId: 'br1', name: 'Branch 1', timeZone: 'America/Vancouver' },
        // Each branch's own time zone (not a fixed one):
        { branchId: 'br2', name: 'Branch 2', timeZone: 'America/Toronto' },
      ],
    });
    // The id comes only from the token.
    expect(askedProfile).toStrictEqual([STAFF_ID]);
  });

  it("asks for the caller's own profile (another staff member's id)", async () => {
    const other = '01JF00000000000000000000ZZ';
    const { api, askedProfile } = meApi({
      displayName: 'Bo',
      branchIds: ['br1'],
    });
    await api(fakeEvent('GET /staff/me', staffClaims({ userId: other })));
    expect(askedProfile).toStrictEqual([other]);
  });

  it("keeps the profile's order", async () => {
    const { api } = meApi({ displayName: 'Aki', branchIds: ['br2', 'br1'] });
    const body = bodyOf(
      await api(fakeEvent('GET /staff/me', staffClaims())),
    ) as { branches: { branchId: string }[] };
    expect(body.branches.map((b) => b.branchId)).toStrictEqual(['br2', 'br1']);
  });

  it('leaves out closed and missing branches', async () => {
    const { api, askedBranches } = meApi({
      displayName: 'Aki',
      branchIds: ['br9', 'br1', 'br7'],
    });
    const body = bodyOf(
      await api(fakeEvent('GET /staff/me', staffClaims())),
    ) as { branches: { branchId: string }[] };
    expect(body.branches.map((b) => b.branchId)).toStrictEqual(['br1']);
    expect(askedBranches).toStrictEqual(['br9', 'br1', 'br7']);
  });

  it('an empty list when no branch is open (the tablet says "ask the manager")', async () => {
    const { api } = meApi({ displayName: 'Aki', branchIds: ['br9'] });
    const result = await api(fakeEvent('GET /staff/me', staffClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({ displayName: 'Aki', branches: [] });
  });

  it('answers 403 NO_STAFF_PROFILE for staff without a profile', async () => {
    const { api, askedBranches } = meApi(null);
    const result = await api(fakeEvent('GET /staff/me', staffClaims()));
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'NO_STAFF_PROFILE' });
    expect(askedBranches).toHaveLength(0);
  });

  it('a member never reaches the route (the store is not even asked)', async () => {
    const { api, askedProfile } = meApi({
      displayName: 'Aki',
      branchIds: ['br1'],
    });
    const result = await api(fakeEvent('GET /staff/me', memberClaims()));
    expect(result.statusCode).toBe(403);
    expect(askedProfile).toHaveLength(0);
  });

  it('logs counts only: no name, no branch ids', async () => {
    const { api, lines } = meApi({
      displayName: 'Aki',
      branchIds: ['br1', 'br9'],
    });
    await api(fakeEvent('GET /staff/me', staffClaims()));
    const line = JSON.parse(
      lines.find((l) => l.includes('staff profile read'))!,
    );
    expect(line).toMatchObject({ branchCount: 2, openBranches: 1 });
    const all = lines.join('\n');
    expect(all).not.toContain('Aki');
    expect(all).not.toContain('br1');
  });

  it('a broken profile or branch answers 500, not a crash', async () => {
    const api = createApiHandler({
      fn: 'staff-api',
      requireGroup: 'staff',
      routes: staffRoutes(() => ({
        ...fakeStore,
        getStaffProfile: async () => {
          throw new Error(
            'Invalid staff profile: branchIds must have 1 to 20 branches',
          );
        },
      })),
      write: () => {},
    });
    const result = await api(fakeEvent('GET /staff/me', staffClaims()));
    expect(result.statusCode).toBe(500);
    expect(bodyOf(result)).toStrictEqual({ error: 'SERVER_ERROR' });
  });
});
