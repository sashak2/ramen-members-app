import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/local-date';
import type { StoredCard } from '../../src/lib/items';
import { SEED_CONFIG } from '../../src/lib/seed-data';
import {
  cardUpdateExpression,
  planStamp,
  stampTransactItems,
  type StampInput,
} from '../../src/lib/stamp-plan';

const MEMBER = '01JEMEMBER0000000000000000';
const STAFF = '01JESTAFF00000000000000000';
const STAMP_ID = '01JFSTAMP00000000000000001';
const RESET_ID = '01JFRESET00000000000000001';
const SCAN_ID = 'AbCd_EfGh-IjKlMn';
const PK = `MEMBER#${MEMBER}`;

// 19:30 UTC on Dec 14 = 12:30 in Vancouver (UTC-7 all year since 2026).
const AT = new Date('2026-12-14T19:30:00.000Z');
const TODAY = '2026-12-14';
const DAY = 24 * 60 * 60;
// Computed, not typed by hand (M9 lesson 4).
const AT_SECONDS = Math.ceil(AT.getTime() / 1000);

function input(fields: Partial<StampInput> = {}): StampInput {
  return {
    memberId: MEMBER,
    staffId: STAFF,
    branch: { branchId: 'br1', timeZone: 'America/Vancouver' },
    scanId: SCAN_ID,
    stampId: STAMP_ID,
    resetEventId: RESET_ID,
    requestId: 'req-1',
    at: AT,
    config: SEED_CONFIG,
    stored: null,
    ...fields,
  };
}

function stored(stamps: number, version = 3, extra = {}): StoredCard {
  return {
    card: {
      cardNo: 1,
      stamps,
      startedOn: '2026-11-01',
      lastVisitOn: '2026-12-10',
      ...extra,
    },
    version,
  };
}

/** planStamp, failing the test if it refused. */
function okPlan(fields: Partial<StampInput> = {}) {
  const plan = planStamp(input(fields));
  if (!plan.ok) throw new Error(`refused: ${plan.reason}`);
  return plan;
}

describe('planStamp: a new member’s first stamp', () => {
  const plan = okPlan();

  it('creates the card (no CARD item may exist yet) at version 1', () => {
    expect(plan.cardUpdate).toStrictEqual({
      key: { PK, SK: 'CARD' },
      expectedVersion: null,
      memberId: MEMBER,
      card: { cardNo: 1, stamps: 1, startedOn: TODAY, lastVisitOn: TODAY },
      version: 1,
      updatedAt: AT.toISOString(),
    });
  });

  it('writes today’s VISIT, without lastVisitBefore (no visit before)', () => {
    expect(plan.visit).toStrictEqual({
      PK,
      SK: `VISIT#${TODAY}`,
      type: 'VISIT',
      memberId: MEMBER,
      visitOn: TODAY,
      kind: 'STAMP',
      branchId: 'br1',
      cardNo: 1,
      stampNo: 1,
      eventId: STAMP_ID,
      staffId: STAFF,
      at: AT.toISOString(),
      expiresAt: AT_SECONDS + 30 * DAY,
    });
  });

  it('writes one STAMP log row with ids only (no email exists anywhere here)', () => {
    expect(plan.logRows).toStrictEqual([
      {
        PK: `DAY#${TODAY}`,
        SK: `${AT.toISOString()}#${STAMP_ID}`,
        eventId: STAMP_ID,
        at: AT.toISOString(),
        day: TODAY,
        action: 'STAMP',
        memberId: MEMBER,
        staffId: STAFF,
        branchId: 'br1',
        cardNo: 1,
        stampsBefore: 0,
        stampsAfter: 1,
        requestId: 'req-1',
        GSI1PK: PK,
        GSI1SK: `${AT.toISOString()}#${STAMP_ID}`,
        expiresAt: AT_SECONDS + 60 * DAY,
      },
    ]);
  });

  it('unlocks nothing and saves no reward', () => {
    expect(plan.unlocked).toBeUndefined();
    expect(plan.reward).toBeUndefined();
    expect(plan.reset).toBeUndefined();
  });
});

describe('planStamp: expiry times (TTL) are never earlier than asked', () => {
  it('rounds a time with milliseconds UP to the next second', () => {
    // A real clock has milliseconds; AT above doesn't, so test it here.
    const at = new Date(AT.getTime() + 400);
    const plan = okPlan({ at });
    expect(plan.visit.expiresAt).toBe(AT_SECONDS + 1 + 30 * DAY);
    expect(plan.logRows[0].expiresAt).toBe(AT_SECONDS + 1 + 60 * DAY);
  });
});

describe('planStamp: an existing card', () => {
  it('expects the version it read and writes the next one', () => {
    const plan = okPlan({ stored: stored(2, 7) });
    expect(plan.cardUpdate.expectedVersion).toBe(7);
    expect(plan.cardUpdate.version).toBe(8);
    expect(plan.cardUpdate.card).toStrictEqual({
      cardNo: 1,
      stamps: 3,
      startedOn: '2026-11-01',
      lastVisitOn: TODAY,
    });
  });

  it('keeps the card’s last visit in the VISIT item (for stamp Undo)', () => {
    expect(okPlan({ stored: stored(2) }).visit.lastVisitBefore).toBe(
      '2026-12-10',
    );
  });

  it('a hand-written card without a version: expects 0, writes 1', () => {
    const plan = okPlan({ stored: stored(2, 0) });
    expect(plan.cardUpdate.expectedVersion).toBe(0);
    expect(plan.cardUpdate.version).toBe(1);
  });

  it('logs stamps before and after', () => {
    expect(okPlan({ stored: stored(6) }).logRows[0]).toMatchObject({
      stampsBefore: 6,
      stampsAfter: 7,
    });
  });
});

describe('planStamp: rewards at 5 and 10 (CONFIG numbers)', () => {
  it.each([
    [4, 'TOPPING'],
    [9, 'RAMEN'],
  ] as const)(
    'stamp after %i unlocks %s, ready from the next visit',
    (stamps, kind) => {
      const plan = okPlan({ stored: stored(stamps) });
      expect(plan.unlocked).toBe(kind);
      expect(plan.reward).toStrictEqual({
        PK,
        SK: `CARD#REWARD#${kind}`,
        type: 'REWARD',
        memberId: MEMBER,
        cardNo: 1,
        reward: kind,
        status: 'READY',
        unlockedOn: TODAY,
        unlockEventId: STAMP_ID,
        createdAt: AT.toISOString(),
      });
      expect(plan.logRows[0].unlocked).toBe(kind);
    },
  );

  it('uses the numbers from CONFIG, not 5 and 10', () => {
    const config = { ...SEED_CONFIG, toppingAt: 3, ramenAt: 6 };
    expect(okPlan({ config, stored: stored(2) }).unlocked).toBe('TOPPING');
    expect(okPlan({ stored: stored(2) }).unlocked).toBeUndefined();
  });

  it('a stamp that unlocks nothing has no `unlocked` field in its log row', () => {
    expect(okPlan({ stored: stored(5) }).logRows[0]).not.toHaveProperty(
      'unlocked',
    );
  });
});

describe('planStamp: refusals', () => {
  it('refuses a 2nd stamp today (also after a free ramen today)', () => {
    const card = stored(3, 3, { lastVisitOn: TODAY });
    expect(planStamp(input({ stored: card }))).toStrictEqual({
      ok: false,
      reason: 'ALREADY_VISITED_TODAY',
    });
  });

  it('refuses a full card (the free ramen comes next)', () => {
    expect(planStamp(input({ stored: stored(10) }))).toStrictEqual({
      ok: false,
      reason: 'CARD_FULL',
    });
  });

  it('uses the BRANCH’s date: 06:30 UTC on Dec 15 is still Dec 14 in Vancouver', () => {
    const at = new Date('2026-12-15T06:30:00.000Z');
    const card = stored(3, 3, { lastVisitOn: TODAY });
    expect(planStamp(input({ at, stored: card })).ok).toBe(false);
    // …but in Toronto (UTC-5) it is already Dec 15.
    const toronto = { branchId: 'br1', timeZone: 'America/Toronto' };
    expect(planStamp(input({ at, stored: card, branch: toronto })).ok).toBe(
      true,
    );
  });
});

describe('planStamp: the 180-day reset is saved first', () => {
  // Last visit 180 days before today = reset day (M3: resets ON that day).
  const lastVisitOn = addDays(TODAY, -180);
  const old = stored(7, 9, {
    lastVisitOn,
    topping: { status: 'READY', unlockedOn: lastVisitOn },
  });
  const plan = okPlan({ stored: old });

  it('writes CARD_RESET (what was lost), then STAMP, in that order', () => {
    expect(plan.logRows.map((row) => row.action)).toStrictEqual([
      'CARD_RESET',
      'STAMP',
    ]);
    const resetAt = new Date(AT.getTime() - 1);
    expect(plan.logRows[0]).toMatchObject({
      SK: `${resetAt.toISOString()}#${RESET_ID}`,
      eventId: RESET_ID,
      action: 'CARD_RESET',
      cardNo: 1,
      stampsBefore: 7,
      stampsAfter: 0,
      lostRewards: ['TOPPING'],
    });
    // The reset row sorts before the stamp row of the same day.
    expect(String(plan.logRows[0].SK) < String(plan.logRows[1].SK)).toBe(true);
  });

  it('then stamps the fresh card: 0 → 1, same card number, started today', () => {
    expect(plan.reset).toStrictEqual({ stamps: 7, rewards: ['TOPPING'] });
    expect(plan.logRows[1]).toMatchObject({ stampsBefore: 0, stampsAfter: 1 });
    expect(plan.cardUpdate.card).toStrictEqual({
      cardNo: 1,
      stamps: 1,
      startedOn: TODAY,
      lastVisitOn: TODAY,
    });
    // Still the version that was read: the reset and the stamp are ONE write.
    expect(plan.cardUpdate.expectedVersion).toBe(9);
  });

  it('the VISIT has no lastVisitBefore: Undo keeps the reset (a reset isn’t a visit)', () => {
    expect(plan.visit).not.toHaveProperty('lastVisitBefore');
  });

  it('a reset that lost no reward has no lostRewards field', () => {
    const plain = okPlan({ stored: stored(2, 1, { lastVisitOn }) });
    expect(plain.logRows[0]).not.toHaveProperty('lostRewards');
  });

  it('a full card that reset gets a stamp (no CARD_FULL)', () => {
    expect(okPlan({ stored: stored(10, 1, { lastVisitOn }) }).card.stamps).toBe(
      1,
    );
  });

  it('one day earlier: no reset', () => {
    const plan = okPlan({
      stored: stored(7, 9, { lastVisitOn: addDays(TODAY, -179) }),
    });
    expect(plan.reset).toBeUndefined();
    expect(plan.logRows).toHaveLength(1);
    expect(plan.card.stamps).toBe(8);
  });
});

describe('planStamp: ids are checked', () => {
  it.each([
    ['memberId', { memberId: 'x' }],
    ['staffId', { staffId: `${STAFF}#` }],
    ['stampId', { stampId: 'not-a-ulid' }],
    [
      'branchId',
      { branch: { branchId: 'BR1', timeZone: 'America/Vancouver' } },
    ],
  ])('throws on a bad %s', (_name, fields) => {
    expect(() => planStamp(input(fields))).toThrow('Invalid');
  });
});

describe('stampTransactItems: one transaction, in this order', () => {
  const tables = { appTable: 'App', logTable: 'Log' };

  it('guard check, VISIT, CARD, then the log row', () => {
    const plan = okPlan({ stored: stored(2) });
    const items = stampTransactItems(plan, input(), tables);
    expect(items.map((item) => Object.keys(item)[0])).toStrictEqual([
      'ConditionCheck',
      'Put',
      'Update',
      'Put',
    ]);
    expect(items[1].Put).toStrictEqual({
      TableName: 'App',
      Item: plan.visit,
      ConditionExpression: 'attribute_not_exists(PK)',
    });
    expect(items[3].Put).toStrictEqual({
      TableName: 'Log',
      Item: plan.logRows[0],
    });
  });

  it('checks the QR guard: same staff, same branch, scanned in the last 15 minutes', () => {
    const items = stampTransactItems(okPlan(), input(), tables);
    expect(items[0].ConditionCheck).toStrictEqual({
      TableName: 'App',
      Key: { PK: `QR#${SCAN_ID}`, SK: 'QR' },
      ConditionExpression:
        '#scannedBy = :staffId AND #branchId = :branchId AND #scannedAt >= :since',
      ExpressionAttributeNames: {
        '#scannedBy': 'scannedBy',
        '#branchId': 'branchId',
        '#scannedAt': 'scannedAt',
      },
      ExpressionAttributeValues: {
        ':staffId': STAFF,
        ':branchId': 'br1',
        ':since': new Date(AT.getTime() - 900_000).toISOString(),
      },
    });
  });

  it('adds the reward and both log rows when there are some', () => {
    const lastVisitOn = addDays(TODAY, -200);
    const resetPlan = okPlan({ stored: stored(4, 1, { lastVisitOn }) });
    expect(stampTransactItems(resetPlan, input(), tables)).toHaveLength(5);
    const rewardPlan = okPlan({ stored: stored(4) });
    const items = stampTransactItems(rewardPlan, input(), tables);
    expect(items).toHaveLength(5);
    expect(items[3].Put).toStrictEqual({
      TableName: 'App',
      Item: rewardPlan.reward,
    });
  });
});

describe('cardUpdateExpression: the optimistic lock', () => {
  const base = okPlan().cardUpdate;

  it('new card: only if no CARD item exists', () => {
    const update = cardUpdateExpression(base);
    expect(update.ConditionExpression).toBe('attribute_not_exists(PK)');
    expect(update.ExpressionAttributeValues).not.toHaveProperty(':expected');
  });

  it('hand-written card: only if it still has no version', () => {
    const update = cardUpdateExpression({ ...base, expectedVersion: 0 });
    expect(update.ConditionExpression).toBe(
      'attribute_exists(PK) AND attribute_not_exists(#version)',
    );
    expect(update.ExpressionAttributeValues).not.toHaveProperty(':expected');
  });

  it('normal card: only if the version is still the one we read', () => {
    const update = cardUpdateExpression({
      ...base,
      expectedVersion: 7,
      version: 8,
    });
    expect(update.ConditionExpression).toBe('#version = :expected');
    expect(update.ExpressionAttributeValues).toMatchObject({
      ':expected': 7,
      ':version': 8,
    });
  });

  it('sets every card field and keeps createdAt from the first stamp', () => {
    const update = cardUpdateExpression(base);
    expect(update.UpdateExpression).toContain(
      '#createdAt = if_not_exists(#createdAt, :at)',
    );
    expect(update.ExpressionAttributeValues).toStrictEqual({
      ':type': 'CARD',
      ':memberId': MEMBER,
      ':cardNo': 1,
      ':stamps': 1,
      ':startedOn': TODAY,
      ':lastVisitOn': TODAY,
      ':version': 1,
      ':at': AT.toISOString(),
    });
  });
});
