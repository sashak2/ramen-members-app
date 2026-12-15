// POST /staff/scan (M9.2) through the shared handler, with a fake store, a
// fixed clock and a known QR key. Real QR codes are made with createQrToken,
// so the route checks them exactly as it will on AWS.
import { describe, expect, it } from 'vitest';
import type { Card } from '../src/domain/card';
import type { Branch, QrScan, StaffProfile } from '../src/lib/items';
import { createApiHandler } from '../src/lib/handler';
import { createQrToken, qrKeyFromSecret } from '../src/lib/qr-token';
import { SEED_CONFIG } from '../src/lib/seed-data';
import type { AppStore, Visit } from '../src/lib/store';
import { staffRoutes } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';
import { STAMP_METHODS_NOT_USED } from './lib/not-used';

const KEY = qrKeyFromSecret(
  'scan-test-key-0123456789abcdefghijklmnopqrstuvwxyz0123',
);
const OTHER_KEY = qrKeyFromSecret(
  'another-key-0123456789abcdefghijklmnopqrstuvwxyz01234',
);

// 06:30 UTC on Dec 12 = 23:30 on Dec 11 in Vancouver, 01:30 on Dec 12 in Toronto.
const NOW = new Date('2026-12-12T06:30:00Z');
const MADE = new Date(NOW.getTime() - 10_000); // the code was made 10 s ago
const ROUTE = 'POST /staff/scan';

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

/** A fresh member QR code: valid for 60 s from MADE (so 50 s left at NOW). */
function memberCode(memberId = MEMBER_ID, key = KEY) {
  return createQrToken(memberId, key, MADE, 60);
}

function body(token: string, branchId = 'br1'): string {
  return JSON.stringify({ token, branchId });
}

interface Setup {
  profile?: StaffProfile | null;
  /** Other staff members' profiles, by user id (M10.4: "by Ken"). */
  others?: Record<string, StaffProfile>;
  card?: Card | null;
  /** Today's VISIT item (M10.4), if any. */
  visit?: Visit | null;
  clock?: Date;
  key?: () => Promise<typeof KEY>;
}

/**
 * A staff API whose fake store remembers every guard (like the real
 * conditional Put) and records what it was asked. Rules differ from the
 * defaults (topping 6, ramen 12) so a hard-coded 5 or 10 would show.
 */
function scanApi(setup: Setup = {}) {
  const guards = new Set<string>();
  const claims: QrScan[] = [];
  const askedCards: string[] = [];
  const askedBranches: string[] = [];
  const askedVisits: string[] = [];
  let keyReads = 0;
  const lines: string[] = [];
  const store: AppStore = {
    getShopConfig: async () => ({ ...SEED_CONFIG, toppingAt: 6, ramenAt: 12 }),
    getBranch: async (branchId) => {
      askedBranches.push(branchId);
      return BRANCHES[branchId] ?? null;
    },
    getCard: async (userId) => {
      askedCards.push(userId);
      return setup.card ?? null;
    },
    getStaffProfile: async (userId) => {
      // With `others` set (5b tests), other ids are looked up there.
      if (setup.others && userId !== STAFF_ID) {
        return setup.others[userId] ?? null;
      }
      return setup.profile === undefined
        ? { displayName: 'Aki', branchIds: ['br1', 'br2', 'br9', 'br7'] }
        : setup.profile;
    },
    claimQrToken: async (scan) => {
      claims.push(scan);
      if (guards.has(scan.tokenId)) return false;
      guards.add(scan.tokenId);
      return true;
    },
    ...STAMP_METHODS_NOT_USED,
    getVisit: async (userId, day) => {
      askedVisits.push(`${userId} ${day}`);
      return setup.visit ?? null;
    },
  };
  const api = createApiHandler({
    fn: 'staff-api',
    requireGroup: 'staff',
    routes: staffRoutes(
      () => store,
      () => setup.clock ?? NOW,
      async () => {
        keyReads++;
        return setup.key ? setup.key() : KEY;
      },
    ),
    write: (line) => lines.push(line),
  });
  return {
    api,
    claims,
    askedCards,
    askedBranches,
    askedVisits,
    lines,
    keyReads: () => keyReads,
  };
}

describe('POST /staff/scan: today’s visit for 5b (M10.4)', () => {
  const OTHER_STAFF = '01JF0000000000000000000003';
  // Visited today at br1 (Vancouver): NOW is 23:30 on Dec 11 there.
  const card: Card = {
    cardNo: 1,
    stamps: 3,
    startedOn: '2026-11-01',
    lastVisitOn: '2026-12-11',
  };
  // 03:41 UTC on Dec 12 = 20:41 on Dec 11 in Vancouver (UTC-7 all year).
  const STAMPED_AT = new Date('2026-12-12T03:41:00Z');
  const scan = (setup: Setup) =>
    scanApi({ card, ...setup }).api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );

  it('by you: the branch’s clock time and your own first name', async () => {
    const visit = {
      eventId: 'E',
      stampNo: 3,
      at: STAMPED_AT,
      staffId: STAFF_ID,
    };
    expect(bodyOf(await scan({ visit }))).toMatchObject({
      visitedToday: true,
      visit: { time: '20:41', staffName: 'Aki', byYou: true },
    });
  });

  it('by another staff member: their first name (as the admin log shows)', async () => {
    const visit = {
      eventId: 'E',
      stampNo: 3,
      at: STAMPED_AT,
      staffId: OTHER_STAFF,
    };
    const others = {
      [OTHER_STAFF]: { displayName: 'Ken', branchIds: ['br2'] },
    };
    expect(bodyOf(await scan({ visit, others }))).toMatchObject({
      visit: { time: '20:41', staffName: 'Ken', byYou: false },
    });
  });

  it('by someone whose profile is gone: no name', async () => {
    const visit = {
      eventId: 'E',
      stampNo: 3,
      at: STAMPED_AT,
      staffId: OTHER_STAFF,
    };
    // `others` is set, but holds no profile for OTHER_STAFF.
    expect(bodyOf(await scan({ visit, others: {} }))).toMatchObject({
      visit: { time: '20:41', staffName: null, byYou: false },
    });
  });

  it('a visit without a time: no visit details (the banner still shows)', async () => {
    const visit = { eventId: 'E', stampNo: 3, at: null, staffId: STAFF_ID };
    expect(bodyOf(await scan({ visit }))).toMatchObject({
      visitedToday: true,
      visit: null,
    });
  });

  it('no visit today: the VISIT isn’t even read', async () => {
    const { api, askedVisits } = scanApi({
      card: { ...card, lastVisitOn: '2026-12-08' },
    });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect(bodyOf(result)).toMatchObject({ visitedToday: false, visit: null });
    expect(askedVisits).toStrictEqual([]);
  });

  it('reads the visit of the scanned member, on the branch’s day', async () => {
    const { api, askedVisits } = scanApi({ card });
    await api(fakeEvent(ROUTE, staffClaims(), body(memberCode().token)));
    expect(askedVisits).toStrictEqual([`${MEMBER_ID} 2026-12-11`]);
  });
});

describe('POST /staff/scan: a good scan', () => {
  it("answers the member's card for screen 5 (no email, no member id)", async () => {
    const { api, askedCards } = scanApi({
      card: {
        cardNo: 1,
        stamps: 6,
        startedOn: '2026-11-01',
        lastVisitOn: '2026-12-08',
        topping: { status: 'READY', unlockedOn: '2026-12-08' },
      },
    });
    const { token } = memberCode();
    const result = await api(fakeEvent(ROUTE, staffClaims(), body(token)));

    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({ 'cache-control': 'no-store' });
    expect(bodyOf(result)).toStrictEqual({
      today: '2026-12-11', // Vancouver's date (br1), not UTC's Dec 12
      label: '1st card',
      stamps: 6,
      toppingAt: 6, // from CONFIG
      ramenAt: 12,
      topping: 'READY',
      ramen: 'NOT_UNLOCKED',
      toppingEndsWithCard: false,
      visitedToday: false,
      freeRamenToday: false,
      lastVisitOn: '2026-12-08',
      wasReset: false,
      // M10.3 (changed on purpose): the code's token id, which the tablet
      // sends back with Add stamp. A random id, not the member id.
      scanId: token.split('.')[3],
      visit: null, // M10.4: no visit today
    });
    // The card of the member in the QR code, not the staff member's own.
    expect(askedCards).toStrictEqual([MEMBER_ID]);
    expect(result.body).not.toContain(MEMBER_ID);
  });

  it('records the scan: this code, this member, this staff member, this branch, now', async () => {
    const { api, claims } = scanApi();
    const code = memberCode();
    await api(fakeEvent(ROUTE, staffClaims(), body(code.token, 'br2')));
    expect(claims).toStrictEqual([
      {
        tokenId: code.token.split('.')[3],
        memberId: MEMBER_ID,
        staffId: STAFF_ID,
        branchId: 'br2',
        scannedAt: NOW,
        tokenExpiresAt: code.expiresAt,
      },
    ]);
  });

  it('uses the staff id from the token (another staff member)', async () => {
    const other = '01JF00000000000000000000ZZ';
    const { api, claims } = scanApi();
    await api(
      fakeEvent(
        ROUTE,
        staffClaims({ userId: other }),
        body(memberCode().token),
      ),
    );
    expect(claims[0].staffId).toBe(other);
  });

  it('reads the card of whoever is in the code (another member)', async () => {
    const other = '01JF00000000000000000000YY';
    const { api, askedCards } = scanApi();
    await api(fakeEvent(ROUTE, staffClaims(), body(memberCode(other).token)));
    expect(askedCards).toStrictEqual([other]);
  });

  it('"today" is the BRANCH’s date: Vancouver and Toronto differ at 06:30 UTC', async () => {
    const card: Card = {
      cardNo: 1,
      stamps: 3,
      startedOn: '2026-11-01',
      lastVisitOn: '2026-12-11',
    };
    const atBr1 = await scanApi({ card }).api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token, 'br1')),
    );
    const atBr2 = await scanApi({ card }).api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token, 'br2')),
    );
    expect(bodyOf(atBr1)).toMatchObject({
      today: '2026-12-11',
      visitedToday: true,
    });
    expect(bodyOf(atBr2)).toMatchObject({
      today: '2026-12-12',
      visitedToday: false,
    });
  });

  it('a new member (no card yet) gets an empty 1st card, and nothing else is written', async () => {
    const { api, claims } = scanApi({ card: null });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toMatchObject({
      stamps: 0,
      label: '1st card',
      lastVisitOn: null,
    });
    expect(claims).toHaveLength(1); // only the guard
  });

  it('a staff member may scan their own member code (stamp rules come in M10)', async () => {
    const { api } = scanApi();
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode(STAFF_ID).token)),
    );
    expect(result.statusCode).toBe(200);
  });

  it('logs numbers and true / false only: no code, ids or branch', async () => {
    const { api, lines } = scanApi();
    const code = memberCode();
    await api(fakeEvent(ROUTE, staffClaims(), body(code.token, 'br2')));
    const ok = lines.find((l) => l.includes('scan ok'))!;
    expect(JSON.parse(ok)).toMatchObject({
      hasCard: false,
      stamps: 0,
      visitedToday: false,
    });
    const all = lines.join('\n');
    for (const secret of [
      code.token,
      code.token.split('.')[3],
      MEMBER_ID,
      STAFF_ID,
      'br2',
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});

describe('POST /staff/scan: refusals (screen 8c)', () => {
  it('the SAME code a second time: 409 QR_ALREADY_USED, the card is not read', async () => {
    const { api, askedCards } = scanApi();
    const { token } = memberCode();
    const first = await api(fakeEvent(ROUTE, staffClaims(), body(token)));
    const second = await api(
      fakeEvent(ROUTE, staffClaims(), body(token, 'br2')),
    );
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(409);
    expect(bodyOf(second)).toStrictEqual({ error: 'QR_ALREADY_USED' });
    expect(askedCards).toHaveLength(1);
  });

  it('a NEW code from the same member works again (codes change every 30 s)', async () => {
    const { api } = scanApi();
    const first = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    const second = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect([first.statusCode, second.statusCode]).toStrictEqual([200, 200]);
  });

  it.each<[string, Date, number, string | null]>([
    ['1 ms before the end', new Date(MADE.getTime() + 59_999), 200, null],
    ['at its exact end', new Date(MADE.getTime() + 60_000), 422, 'QR_EXPIRED'],
    ['a minute late', new Date(MADE.getTime() + 120_000), 422, 'QR_EXPIRED'],
  ])('a code scanned %s', async (_name, clock, status, error) => {
    const { api, claims } = scanApi({ clock });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect(result.statusCode).toBe(status);
    if (error) {
      expect(bodyOf(result)).toStrictEqual({ error });
      expect(claims).toHaveLength(0); // an expired code writes no guard
    }
  });

  it.each<[string, () => string]>([
    [
      'a changed code (last character)',
      () => {
        const { token } = memberCode();
        return token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
      },
    ],
    [
      'a code signed with another key (e.g. prod vs dev)',
      () => memberCode(MEMBER_ID, OTHER_KEY).token,
    ],
    ['a website QR code', () => 'https://example.com/menu'],
    ['an empty text', () => ''],
  ])('%s: 422 NOT_A_MEMBER_CARD, nothing written', async (_name, token) => {
    const { api, claims, askedCards } = scanApi();
    const result = await api(fakeEvent(ROUTE, staffClaims(), body(token())));
    expect(result.statusCode).toBe(422);
    expect(bodyOf(result)).toStrictEqual({ error: 'NOT_A_MEMBER_CARD' });
    expect(claims).toHaveLength(0);
    expect(askedCards).toHaveLength(0);
  });

  it.each<[string, string, string[]]>([
    ['not in your profile', 'br3', []],
    ['in your profile but closed', 'br9', ['br9']],
    ['in your profile but no such branch', 'br7', ['br7']],
  ])(
    'a branch %s: 403 NOT_YOUR_BRANCH, the code is NOT used up',
    async (_name, branchId, read) => {
      const { api, claims, askedBranches, lines } = scanApi();
      const { token } = memberCode();
      const result = await api(
        fakeEvent(ROUTE, staffClaims(), body(token, branchId)),
      );
      expect(result.statusCode).toBe(403);
      expect(bodyOf(result)).toStrictEqual({ error: 'NOT_YOUR_BRANCH' });
      expect(claims).toHaveLength(0);
      // Someone else's branch is never even read (profile first).
      expect(askedBranches).toStrictEqual(read);
      // The same code still works at the right branch.
      const retry = await api(
        fakeEvent(ROUTE, staffClaims(), body(token, 'br1')),
      );
      expect(retry.statusCode).toBe(200);
      expect(lines.join('\n')).not.toContain(branchId);
    },
  );

  it('logs the exact reason for staff support, never the code', async () => {
    const { api, lines } = scanApi();
    await api(fakeEvent(ROUTE, staffClaims(), body(memberCode().token, 'br9')));
    const refused = JSON.parse(lines.find((l) => l.includes('scan refused'))!);
    expect(refused).toMatchObject({
      refusal: 'NOT_YOUR_BRANCH',
      reason: 'BRANCH_CLOSED',
    });
  });

  it('staff without a profile: 403 NO_STAFF_PROFILE, nothing written', async () => {
    const { api, claims } = scanApi({ profile: null });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'NO_STAFF_PROFILE' });
    expect(claims).toHaveLength(0);
  });

  it('the code is checked before the branch: expired + wrong branch = QR_EXPIRED', async () => {
    const { api } = scanApi({ clock: new Date(MADE.getTime() + 60_000) });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token, 'br3')),
    );
    expect(bodyOf(result)).toStrictEqual({ error: 'QR_EXPIRED' });
  });

  it.each<[string, string | undefined]>([
    ['no body', undefined],
    ['not JSON', 'scan please'],
    ['a bad branch id', JSON.stringify({ token: 'x', branchId: 'BR#1' })],
  ])('%s: 400 BAD_REQUEST, the key is not even read', async (_name, raw) => {
    const { api, keyReads } = scanApi();
    const result = await api(fakeEvent(ROUTE, staffClaims(), raw));
    expect(result.statusCode).toBe(400);
    expect(bodyOf(result)).toStrictEqual({ error: 'BAD_REQUEST' });
    expect(keyReads()).toBe(0);
  });

  it('a member (not staff) never reaches the route: 403 FORBIDDEN', async () => {
    const { api, keyReads, claims } = scanApi();
    const result = await api(
      fakeEvent(ROUTE, memberClaims(), body(memberCode().token)),
    );
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'FORBIDDEN' });
    expect(keyReads()).toBe(0);
    expect(claims).toHaveLength(0);
  });

  it('no token: 401', async () => {
    const { api } = scanApi();
    const result = await api(
      fakeEvent(ROUTE, undefined, body(memberCode().token)),
    );
    expect(result.statusCode).toBe(401);
  });

  it('the key cannot be read: 500 (not a crash), nothing written', async () => {
    const { api, claims } = scanApi({
      key: async () => {
        throw new Error('AccessDeniedException');
      },
    });
    const result = await api(
      fakeEvent(ROUTE, staffClaims(), body(memberCode().token)),
    );
    expect(result.statusCode).toBe(500);
    expect(bodyOf(result)).toStrictEqual({ error: 'SERVER_ERROR' });
    expect(claims).toHaveLength(0);
  });
});
