// The stamp transaction (M10.2) on a real DynamoDB engine. The plan and the
// transaction items are pure code (stamp-plan.ts); here DynamoDB Local runs
// them, so the conditions, the expressions and "all or nothing" are real.
// The store method and the route that send it come in M10.3.

import { QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/domain/local-date';
import {
  parseStoredCard,
  qrGuardItem,
  type StoredCard,
} from '../src/lib/items';
import { SEED_CONFIG } from '../src/lib/seed-data';
import {
  planStamp,
  stampTransactItems,
  type StampInput,
} from '../src/lib/stamp-plan';
import { dynamoQuery, dynamoPutIfNew } from '../src/lib/store';
import {
  createTestTables,
  deleteTestTables,
  localClient,
  localDocumentClient,
  type TestTables,
} from './local-dynamo';

const STAFF = '01JESTAFF00000000000000000';
const OTHER_STAFF = '01JESTAFF00000000000000009';
// 19:30 UTC = 12:30 in Vancouver on Dec 14.
const AT = new Date('2026-12-14T19:30:00.000Z');
const TODAY = '2026-12-14';

const client = localClient();
const doc = localDocumentClient(client);
let tables: TestTables;

beforeAll(async () => {
  tables = await createTestTables(client);
});

afterAll(async () => {
  if (tables) await deleteTestTables(client, tables);
  client.destroy();
});

// Each test uses its own member and scan, so tests never share a card.
// ULIDs: Crockford base 32 (no I, L, O, U), 26 characters.
let counter = 0;
function fresh(): { member: string; scanId: string; stampId: string } {
  counter += 1;
  const n = String(counter).padStart(4, '0');
  return {
    member: `01JEMEMBER000000000000${n}`,
    scanId: `ScanScanScan${n}`,
    stampId: `01JFSTAMP0000000000000${n}`,
  };
}

/** Writes the QR guard the scan would have written (M9). */
async function scanned(
  member: string,
  scanId: string,
  scannedAt: Date,
  fields: { staffId?: string; branchId?: string } = {},
): Promise<void> {
  await dynamoPutIfNew(doc)(
    tables.appTable,
    qrGuardItem({
      tokenId: scanId,
      memberId: member,
      staffId: fields.staffId ?? STAFF,
      branchId: fields.branchId ?? 'br1',
      scannedAt,
      tokenExpiresAt: new Date(scannedAt.getTime() + 30_000),
    }),
  );
}

/** Reads the card back the way M10.3's store will. */
async function readCard(member: string): Promise<StoredCard | null> {
  return parseStoredCard(
    await dynamoQuery(doc)(tables.appTable, `MEMBER#${member}`, 'CARD'),
  );
}

async function logRows(): Promise<Record<string, unknown>[]> {
  const result = await doc.send(
    new QueryCommand({
      TableName: tables.logTable,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `DAY#${TODAY}` },
    }),
  );
  return result.Items ?? [];
}

/**
 * Plans and sends one stamp, like M10.3 will. Answers 'OK' or the reasons
 * DynamoDB gives per item when it cancels the transaction.
 */
async function stamp(
  fields: Partial<StampInput> &
    Pick<StampInput, 'memberId' | 'scanId' | 'stampId'>,
): Promise<'OK' | string[]> {
  const input: StampInput = {
    staffId: STAFF,
    branch: { branchId: 'br1', timeZone: 'America/Vancouver' },
    resetEventId: `01JFRESET${fields.stampId.slice(9)}`,
    requestId: 'req',
    at: AT,
    config: SEED_CONFIG,
    stored: await readCard(fields.memberId),
    ...fields,
  };
  const plan = planStamp(input);
  if (!plan.ok) return [plan.reason];
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: stampTransactItems(plan, input, tables),
      }),
    );
    return 'OK';
  } catch (error) {
    // TransactionCanceledException lists one reason per item, in order:
    // 'None' = this item was fine, 'ConditionalCheckFailed' = its condition failed.
    const reasons = (error as { CancellationReasons?: { Code?: string }[] })
      .CancellationReasons;
    if (!reasons) throw error;
    return reasons.map((reason) => reason.Code ?? '?');
  }
}

describe('the first stamp', () => {
  it('creates the card, the visit and the log row together', async () => {
    const { member, scanId, stampId } = fresh();
    await scanned(member, scanId, AT);

    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');
    expect(await readCard(member)).toStrictEqual({
      card: { cardNo: 1, stamps: 1, startedOn: TODAY, lastVisitOn: TODAY },
      version: 1,
    });
    const rows = (await logRows()).filter((row) => row.memberId === member);
    expect(rows).toMatchObject([
      { action: 'STAMP', stampsBefore: 0, stampsAfter: 1, eventId: stampId },
    ]);
  });
});

describe('one stamp a day (whiteboard M10 Test: 2nd stamp blocked)', () => {
  it('refuses the 2nd stamp at the database, even when the code thinks it is fine', async () => {
    const { member, scanId, stampId } = fresh();
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');

    // A 2nd tablet read the card BEFORE the first stamp (stored: null), so
    // planStamp can't know: the VISIT condition must stop it.
    const second = fresh();
    await scanned(member, second.scanId, AT);
    const reasons = await stamp({
      memberId: member,
      scanId: second.scanId,
      stampId: second.stampId,
      stored: null,
    });
    // Items: guard check, VISIT, CARD, log row. VISIT exists → refused;
    // the CARD (no card expected, but one exists) fails too.
    expect(reasons).toStrictEqual([
      'None',
      'ConditionalCheckFailed',
      'ConditionalCheckFailed',
      'None',
    ]);

    // All or nothing: still 1 stamp, 1 log row.
    expect((await readCard(member))?.card.stamps).toBe(1);
    const rows = (await logRows()).filter((row) => row.memberId === member);
    expect(rows).toHaveLength(1);
  });

  it('refuses it at ANOTHER branch the same day', async () => {
    const { member, scanId, stampId } = fresh();
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');

    const other = fresh();
    await scanned(member, other.scanId, AT, { branchId: 'br2' });
    const reasons = await stamp({
      memberId: member,
      scanId: other.scanId,
      stampId: other.stampId,
      branch: { branchId: 'br2', timeZone: 'America/Vancouver' },
      stored: null,
    });
    expect(reasons[1]).toBe('ConditionalCheckFailed'); // the VISIT
  });

  it('lets exactly one of two tablets win when both tap at the same moment', async () => {
    const { member, scanId, stampId } = fresh();
    const two = fresh();
    await scanned(member, scanId, AT);
    await scanned(member, two.scanId, AT);
    const results = await Promise.all([
      stamp({ memberId: member, scanId, stampId, stored: null }),
      stamp({
        memberId: member,
        scanId: two.scanId,
        stampId: two.stampId,
        stored: null,
      }),
    ]);
    expect(results.filter((result) => result === 'OK')).toHaveLength(1);
    expect((await readCard(member))?.card.stamps).toBe(1);
  });

  it('allows the next day’s stamp, and the version goes up', async () => {
    const { member, scanId, stampId } = fresh();
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');

    const tomorrow = new Date(AT.getTime() + 24 * 60 * 60 * 1000);
    const next = fresh();
    await scanned(member, next.scanId, tomorrow);
    expect(
      await stamp({
        memberId: member,
        scanId: next.scanId,
        stampId: next.stampId,
        at: tomorrow,
      }),
    ).toBe('OK');
    expect(await readCard(member)).toMatchObject({
      card: { stamps: 2, lastVisitOn: addDays(TODAY, 1) },
      version: 2,
    });
  });
});

describe('the optimistic lock on the CARD', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  /** Stamps the member on `days` different days; answers the last day's time. */
  async function stampDays(member: string, days: number): Promise<Date> {
    let at = AT;
    for (let d = 0; d < days; d += 1) {
      at = new Date(AT.getTime() + d * DAY_MS);
      const ids = fresh();
      await scanned(member, ids.scanId, at);
      const result = await stamp({
        memberId: member,
        scanId: ids.scanId,
        stampId: ids.stampId,
        at,
      });
      expect(result).toBe('OK');
    }
    return at;
  }

  it('refuses a write based on an older version (2 read, 3 stored)', async () => {
    const { member } = fresh();
    const last = await stampDays(member, 3);
    const current = await readCard(member);
    expect(current?.version).toBe(3);

    // The next day, with a card copy that says version 2: another tablet
    // changed the card since this one read it.
    const at = new Date(last.getTime() + DAY_MS);
    const next = fresh();
    await scanned(member, next.scanId, at);
    const reasons = await stamp({
      memberId: member,
      scanId: next.scanId,
      stampId: next.stampId,
      at,
      stored: { ...current!, version: 2 },
    });
    expect(reasons).toStrictEqual([
      'None',
      'None',
      'ConditionalCheckFailed', // only the CARD
      'None',
    ]);
    expect((await readCard(member))?.card.stamps).toBe(3);
  });

  it('a hand-written card without a version: stamps once, then counts versions', async () => {
    const { member, scanId, stampId } = fresh();
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: tables.appTable,
              Item: {
                PK: `MEMBER#${member}`,
                SK: 'CARD',
                cardNo: 1,
                stamps: 2,
                startedOn: '2026-11-01',
                lastVisitOn: '2026-12-10',
              },
            },
          },
        ],
      }),
    );
    expect((await readCard(member))?.version).toBe(0);
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');
    expect(await readCard(member)).toMatchObject({
      card: { stamps: 3 },
      version: 1,
    });
  });

  it('refuses "no version expected" once the card has one', async () => {
    const { member } = fresh();
    const last = await stampDays(member, 1);
    const at = new Date(last.getTime() + DAY_MS);
    const next = fresh();
    await scanned(member, next.scanId, at);
    const stale = await readCard(member);
    const reasons = await stamp({
      memberId: member,
      scanId: next.scanId,
      stampId: next.stampId,
      at,
      stored: { ...stale!, version: 0 },
    });
    expect(reasons[2]).toBe('ConditionalCheckFailed'); // the CARD
    expect((await readCard(member))?.card.stamps).toBe(1);
  });
});

describe('the scan session (QR guard check inside the transaction)', () => {
  // A typed row list: a mixed table passes Vitest but fails typecheck.
  type GuardRow = { staffId?: string; branchId?: string; ago?: number } | null;
  it.each<[string, GuardRow]>([
    ['no scan at all', null],
    ['another staff member’s scan', { staffId: OTHER_STAFF }],
    ['a scan at another branch', { branchId: 'br2' }],
    ['a scan 15 minutes + 1 ms ago', { ago: 900_001 }],
  ])('refuses %s', async (_name, guard) => {
    const { member, scanId, stampId } = fresh();
    if (guard) {
      const scannedAt = new Date(AT.getTime() - (guard.ago ?? 0));
      await scanned(member, scanId, scannedAt, guard);
    }
    const reasons = await stamp({ memberId: member, scanId, stampId });
    expect(reasons[0]).toBe('ConditionalCheckFailed');
    expect(await readCard(member)).toBeNull(); // nothing was written
  });

  it('accepts a scan exactly 15 minutes ago', async () => {
    const { member, scanId, stampId } = fresh();
    await scanned(member, scanId, new Date(AT.getTime() - 900_000));
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');
  });
});

describe('rewards and the 180-day reset, as saved', () => {
  it('saves the topping at stamp 5; the card read shows it', async () => {
    const { member, scanId, stampId } = fresh();
    // 4 stamps from earlier days, written like a 4th stamp would leave them.
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: tables.appTable,
              Item: {
                PK: `MEMBER#${member}`,
                SK: 'CARD',
                cardNo: 1,
                stamps: 4,
                startedOn: '2026-11-01',
                lastVisitOn: '2026-12-10',
                version: 4,
              },
            },
          },
        ],
      }),
    );
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');
    expect(await readCard(member)).toStrictEqual({
      card: {
        cardNo: 1,
        stamps: 5,
        startedOn: '2026-11-01',
        lastVisitOn: TODAY,
        topping: { status: 'READY', unlockedOn: TODAY },
      },
      version: 5,
    });
  });

  it('saves the reset and its log row first; the old topping is ignored after', async () => {
    const { member, scanId, stampId } = fresh();
    const lastVisitOn = addDays(TODAY, -180);
    for (const item of [
      {
        SK: 'CARD',
        cardNo: 2,
        stamps: 6,
        startedOn: addDays(TODAY, -300),
        lastVisitOn,
        version: 6,
      },
      { SK: 'CARD#REWARD#TOPPING', status: 'READY', unlockedOn: lastVisitOn },
    ]) {
      await doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: tables.appTable,
                Item: { PK: `MEMBER#${member}`, ...item },
              },
            },
          ],
        }),
      );
    }
    await scanned(member, scanId, AT);
    expect(await stamp({ memberId: member, scanId, stampId })).toBe('OK');

    // Same card number, 1 stamp, started today, no topping (it belonged to
    // the card before the reset: unlocked before startedOn, so ignored).
    expect(await readCard(member)).toStrictEqual({
      card: { cardNo: 2, stamps: 1, startedOn: TODAY, lastVisitOn: TODAY },
      version: 7,
    });
    const rows = (await logRows())
      .filter((row) => row.memberId === member)
      .sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
    expect(rows).toMatchObject([
      { action: 'CARD_RESET', stampsBefore: 6, lostRewards: ['TOPPING'] },
      { action: 'STAMP', stampsBefore: 0, stampsAfter: 1 },
    ]);
  });
});
