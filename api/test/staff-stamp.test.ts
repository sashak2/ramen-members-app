// POST /staff/stamp (M10.3) with a FAKE store: the order of the checks, and
// the rare answers of a transaction that are hard to cause on purpose (a
// reused token, a version conflict, a guard that changed after it was read).
// The real transaction runs in test-db/staff-stamp.db.test.ts.
import { describe, expect, it } from 'vitest';
import type { Card } from '../src/domain/card';
import { createApiHandler } from '../src/lib/handler';
import type { QrGuard, StaffProfile, StoredCard } from '../src/lib/items';
import { SEED_CONFIG } from '../src/lib/seed-data';
import type { AppStore, StampWrite, Visit } from '../src/lib/store';
import { MAX_STAMP_ATTEMPTS, staffRoutes } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';

const ROUTE = 'POST /staff/stamp';
// 19:30 UTC = 12:30 on Dec 14 in Vancouver.
const NOW = new Date('2026-12-14T19:30:00.000Z');
const TODAY = '2026-12-14';
const SCAN_ID = 'AbCd_EfGh-IjKlMn';
const STAMP_ID = '01JFSTAMP00000000000000001';

const FAILED: StampWrite = {
  ok: false,
  guard: false,
  visit: false,
  card: false,
  busy: false,
  tokenReused: false,
};

function body(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({
    scanId: SCAN_ID,
    branchId: 'br1',
    stampId: STAMP_ID,
    ...fields,
  });
}

interface Setup {
  profile?: StaffProfile | null;
  guard?: QrGuard | null;
  stored?: StoredCard | null;
  /** The VISIT the store finds for today, after the writes so far. */
  visit?: Visit | null;
  /** One answer per writeStamp call, in order. */
  writes?: StampWrite[];
  /** CONFIG; default SEED_CONFIG (topping at 5, ramen at 10). */
  config?: typeof SEED_CONFIG;
}

function stampApi(setup: Setup = {}) {
  const tokens: string[] = [];
  const lines: string[] = [];
  const writes = [...(setup.writes ?? [{ ok: true }])];
  let card: Card | null = setup.stored?.card ?? null;
  const store: AppStore = {
    getShopConfig: async () => setup.config ?? SEED_CONFIG,
    getBranch: async (branchId) => ({
      branchId,
      name: 'Branch 1',
      timeZone: 'America/Vancouver',
      active: true,
    }),
    getCard: async () => card,
    getStaffProfile: async () =>
      setup.profile === undefined
        ? { displayName: 'Aki', branchIds: ['br1'] }
        : setup.profile,
    claimQrToken: async () => true,
    getQrGuard: async () =>
      setup.guard === undefined
        ? {
            memberId: MEMBER_ID,
            scannedBy: STAFF_ID,
            branchId: 'br1',
            scannedAt: new Date(NOW.getTime() - 60_000),
          }
        : setup.guard,
    getStoredCard: async () => setup.stored ?? null,
    getVisit: async () => setup.visit ?? null,
    writeStamp: async (plan, _input, token) => {
      tokens.push(token);
      const next = writes.shift() ?? { ok: true };
      if (next.ok) card = plan.card;
      return next;
    },
  };
  let ids = 0;
  const api = createApiHandler({
    fn: 'staff-api',
    requireGroup: 'staff',
    routes: staffRoutes(
      () => store,
      () => NOW,
      async () => {
        throw new Error('the stamp never needs the QR key');
      },
      () => `01JFRESET0000000000000000${(ids += 1)}`,
    ),
    write: (line) => lines.push(line),
  });
  return { api, tokens, lines };
}

const call = (api: ReturnType<typeof stampApi>['api'], b = body()) =>
  api(fakeEvent(ROUTE, staffClaims(), b));

describe('POST /staff/stamp: a stamp is added', () => {
  it('answers the card after the stamp (screen 5), never the member id', async () => {
    const { api, tokens } = stampApi();
    const result = await call(api);
    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({ 'cache-control': 'no-store' });
    expect(bodyOf(result)).toMatchObject({
      card: { today: TODAY, stamps: 1, visitedToday: true },
      unlocked: null,
    });
    expect(result.body).not.toContain(MEMBER_ID);
    // The 1st try uses the stamp id as the ClientRequestToken.
    expect(tokens).toStrictEqual([STAMP_ID]);
  });

  it('says which reward the stamp unlocked', async () => {
    const stored = {
      card: {
        cardNo: 1,
        stamps: 4,
        startedOn: '2026-11-01',
        lastVisitOn: '2026-12-10',
      },
      version: 4,
    };
    const { api } = stampApi({ stored });
    expect(bodyOf(await call(api))).toMatchObject({
      card: { stamps: 5, topping: 'NEXT_VISIT' },
      unlocked: 'TOPPING',
    });
  });

  it('logs numbers only: no member, staff, scan or stamp id', async () => {
    const { api, lines } = stampApi();
    await call(api);
    const text = lines.join('\n');
    expect(text).toContain('stamp added');
    for (const secret of [MEMBER_ID, STAFF_ID, SCAN_ID, STAMP_ID]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('POST /staff/stamp: refusals before any write', () => {
  it.each<[string, string, number, string]>([
    ['not JSON', '{', 400, 'BAD_REQUEST'],
    ['no stamp id', body({ stampId: undefined }), 400, 'BAD_REQUEST'],
    [
      'a member id instead of a scan id',
      body({ scanId: MEMBER_ID }),
      400,
      'BAD_REQUEST',
    ],
  ])('%s → %i %s', async (_name, b, status, error) => {
    const { api, tokens } = stampApi();
    const result = await call(api, b);
    expect(result.statusCode).toBe(status);
    expect(bodyOf(result)).toStrictEqual({ error });
    expect(tokens).toHaveLength(0);
  });

  it('a member (not staff) gets 403 FORBIDDEN', async () => {
    const { api } = stampApi();
    const result = await api(fakeEvent(ROUTE, memberClaims(), body()));
    expect(result.statusCode).toBe(403);
  });

  it('no staff profile → 403 NO_STAFF_PROFILE', async () => {
    const { api } = stampApi({ profile: null });
    expect(bodyOf(await call(api))).toStrictEqual({
      error: 'NO_STAFF_PROFILE',
    });
  });

  it('a branch that is not yours → 403 NOT_YOUR_BRANCH', async () => {
    const { api, tokens } = stampApi();
    const result = await call(api, body({ branchId: 'br2' }));
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'NOT_YOUR_BRANCH' });
    expect(tokens).toHaveLength(0);
  });

  it.each<[string, QrGuard | null, string]>([
    ['no scan', null, 'NO_SCAN'],
    [
      'another staff member’s scan',
      {
        memberId: MEMBER_ID,
        scannedBy: MEMBER_ID,
        branchId: 'br1',
        scannedAt: NOW,
      },
      'OTHER_STAFF',
    ],
    [
      'a scan older than 15 minutes',
      {
        memberId: MEMBER_ID,
        scannedBy: STAFF_ID,
        branchId: 'br1',
        scannedAt: new Date(NOW.getTime() - 900_001),
      },
      'TOO_OLD',
    ],
  ])(
    '%s → 422 SCAN_EXPIRED (the log says why)',
    async (_name, guard, problem) => {
      const { api, tokens, lines } = stampApi({ guard });
      const result = await call(api);
      expect(result.statusCode).toBe(422);
      expect(bodyOf(result)).toStrictEqual({ error: 'SCAN_EXPIRED' });
      expect(tokens).toHaveLength(0);
      expect(lines.join('\n')).toContain(problem);
    },
  );

  it('already stamped today by ANOTHER request → 409 ALREADY_VISITED_TODAY', async () => {
    const stored = {
      card: {
        cardNo: 1,
        stamps: 3,
        startedOn: '2026-11-01',
        lastVisitOn: TODAY,
      },
      version: 3,
    };
    const { api, tokens } = stampApi({
      stored,
      visit: {
        eventId: '01JFOTHER00000000000000001',
        stampNo: 3,
        at: null,
        staffId: null,
      },
    });
    const result = await call(api);
    expect(result.statusCode).toBe(409);
    expect(bodyOf(result)).toStrictEqual({ error: 'ALREADY_VISITED_TODAY' });
    expect(tokens).toHaveLength(0);
  });

  it('a full card → 409 CARD_FULL', async () => {
    const stored = {
      card: {
        cardNo: 1,
        stamps: 10,
        startedOn: '2026-11-01',
        lastVisitOn: '2026-12-10',
      },
      version: 10,
    };
    const result = await call(stampApi({ stored }).api);
    expect(result.statusCode).toBe(409);
    expect(bodyOf(result)).toStrictEqual({ error: 'CARD_FULL' });
  });
});

describe('POST /staff/stamp: the same stamp sent again (Try again)', () => {
  it('finds its own VISIT before writing: "Stamp added" again, nothing written', async () => {
    const stored = {
      card: {
        cardNo: 1,
        stamps: 5,
        startedOn: '2026-11-01',
        lastVisitOn: TODAY,
      },
      version: 5,
    };
    const { api, tokens, lines } = stampApi({
      stored,
      visit: { eventId: STAMP_ID, stampNo: 5, at: null, staffId: null },
    });
    const result = await call(api);
    expect(result.statusCode).toBe(200);
    // Stamp number 5 = toppingAt: that stamp unlocked the topping.
    expect(bodyOf(result)).toMatchObject({
      card: { stamps: 5 },
      unlocked: 'TOPPING',
    });
    expect(tokens).toHaveLength(0);
    expect(lines.join('\n')).toContain('"repeated":true');
  });

  it('names the reward from CONFIG’s numbers, not 5 and 10', async () => {
    // Topping at 3 here: a hard-coded 5 would answer null (M8 lesson 2).
    const config = { ...SEED_CONFIG, toppingAt: 3, ramenAt: 6 };
    const stored = {
      card: {
        cardNo: 1,
        stamps: 3,
        startedOn: '2026-11-01',
        lastVisitOn: TODAY,
      },
      version: 3,
    };
    for (const [stampNo, unlocked] of [
      [3, 'TOPPING'],
      [6, 'RAMEN'],
      [5, null],
    ] as const) {
      const { api } = stampApi({
        config,
        stored,
        visit: { eventId: STAMP_ID, stampNo, at: null, staffId: null },
      });
      expect(bodyOf(await call(api))).toMatchObject({ unlocked });
    }
  });

  it('a reused token whose stamp IS saved → "Stamp added"', async () => {
    const { api, tokens } = stampApi({
      writes: [{ ...FAILED, tokenReused: true }],
      visit: { eventId: STAMP_ID, stampNo: 1, at: null, staffId: null },
    });
    const result = await call(api);
    expect(result.statusCode).toBe(200);
    expect(tokens).toStrictEqual([STAMP_ID]);
  });

  it('a reused token whose stamp is NOT saved → tries again with a new token', async () => {
    const { api, tokens } = stampApi({
      writes: [{ ...FAILED, tokenReused: true }, { ok: true }],
    });
    expect((await call(api)).statusCode).toBe(200);
    expect(tokens).toStrictEqual([STAMP_ID, `${STAMP_ID}-2`]);
  });
});

describe('POST /staff/stamp: a cancelled transaction', () => {
  it('the VISIT exists and is not ours → 409 ALREADY_VISITED_TODAY', async () => {
    const { api } = stampApi({
      writes: [{ ...FAILED, visit: true, card: true }],
      visit: {
        eventId: '01JFOTHER00000000000000001',
        stampNo: 1,
        at: null,
        staffId: null,
      },
    });
    const result = await call(api);
    expect(result.statusCode).toBe(409);
    expect(bodyOf(result)).toStrictEqual({ error: 'ALREADY_VISITED_TODAY' });
  });

  it('the guard changed between the read and the write → 422 SCAN_EXPIRED', async () => {
    const { api, lines } = stampApi({ writes: [{ ...FAILED, guard: true }] });
    const result = await call(api);
    expect(result.statusCode).toBe(422);
    expect(lines.join('\n')).toContain('GUARD_CHANGED');
  });

  it('a version conflict: reads and plans again, with a new token', async () => {
    const { api, tokens } = stampApi({
      writes: [
        { ...FAILED, card: true },
        { ...FAILED, busy: true },
        { ok: true },
      ],
    });
    expect((await call(api)).statusCode).toBe(200);
    expect(tokens).toStrictEqual([STAMP_ID, `${STAMP_ID}-2`, `${STAMP_ID}-3`]);
  });

  it(`gives up after ${MAX_STAMP_ATTEMPTS} conflicts: a plain 500`, async () => {
    const { api, tokens } = stampApi({
      writes: Array.from({ length: 5 }, () => ({ ...FAILED, card: true })),
    });
    const result = await call(api);
    expect(result.statusCode).toBe(500);
    expect(bodyOf(result)).toStrictEqual({ error: 'SERVER_ERROR' });
    expect(tokens).toHaveLength(MAX_STAMP_ATTEMPTS);
    expect(MAX_STAMP_ATTEMPTS).toBe(3);
  });
});
