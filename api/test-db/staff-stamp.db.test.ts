// POST /staff/stamp (M10.3) end to end on DynamoDB Local: the real handler,
// the real store and the real transaction. Only the clock, the QR key (not
// needed) and the sign-in (fake claims) are fakes.

import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/domain/local-date';
import { createApiHandler } from '../src/lib/handler';
import { qrGuardItem, staffProfileItem } from '../src/lib/items';
import { SEED_CONFIG } from '../src/lib/seed-data';
import {
  createAppStore,
  dynamoGetItem,
  dynamoPutIfNew,
  dynamoQuery,
  dynamoTransactWrite,
} from '../src/lib/store';
import { staffRoutes } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  STAFF_ID,
  staffClaims,
} from '../test/lib/fake-event';
import {
  createTestTables,
  deleteTestTables,
  localClient,
  localDocumentClient,
  type TestTables,
} from './local-dynamo';

const ROUTE = 'POST /staff/stamp';
const AT = new Date('2026-12-14T19:30:00.000Z'); // 12:30 in Vancouver
const TODAY = '2026-12-14';

const client = localClient();
const doc = localDocumentClient(client);
let tables: TestTables;
let clock = AT;

function makeApi() {
  const store = createAppStore({
    appTable: tables.appTable,
    logTable: () => tables.logTable,
    getItem: dynamoGetItem(doc),
    query: dynamoQuery(doc),
    putIfNew: dynamoPutIfNew(doc),
    transactWrite: dynamoTransactWrite(doc),
  });
  return createApiHandler({
    fn: 'staff-api',
    requireGroup: 'staff',
    routes: staffRoutes(
      () => store,
      () => clock,
      async () => {
        throw new Error('not needed');
      },
      ulid,
    ),
    write: () => {},
  });
}
let api: ReturnType<typeof makeApi>;

async function put(item: Record<string, unknown>, table = tables.appTable) {
  await doc.send(new PutCommand({ TableName: table, Item: item }));
}

beforeAll(async () => {
  tables = await createTestTables(client);
  api = makeApi();
  await put({ PK: 'CONFIG', SK: 'RULES', type: 'CONFIG', ...SEED_CONFIG });
  await put({
    PK: 'BRANCH#br1',
    SK: 'PROFILE',
    type: 'BRANCH',
    branchId: 'br1',
    name: 'Branch 1',
    timeZone: 'America/Vancouver',
    active: true,
  });
  await put(
    staffProfileItem(
      STAFF_ID,
      { displayName: 'Aki', branchIds: ['br1'] },
      { createdAt: AT, updatedAt: AT },
    ),
  );
});

afterAll(async () => {
  if (tables) await deleteTestTables(client, tables);
  client.destroy();
});

// A new member, scan and stamp id per test. The stamp id is a NEW ulid()
// every run, like a real tablet: it is the ClientRequestToken, and DynamoDB
// (Local too) remembers a token for 10 minutes, so a fixed id would clash
// with the previous test run's (different) transaction.
let n = 0;
function fresh() {
  n += 1;
  const k = String(n).padStart(4, '0');
  return {
    member: `01JEMEMBER000000000000${k}`,
    scanId: `ScanScanScan${k}`,
    stampId: ulid(),
  };
}

/** The guard a scan by this staff member at br1 would have written. */
async function scan(member: string, scanId: string, at = clock) {
  await dynamoPutIfNew(doc)(
    tables.appTable,
    qrGuardItem({
      tokenId: scanId,
      memberId: member,
      staffId: STAFF_ID,
      branchId: 'br1',
      scannedAt: at,
      tokenExpiresAt: new Date(at.getTime() + 30_000),
    }),
  );
}

function stamp(scanId: string, stampId: string) {
  return api(
    fakeEvent(
      ROUTE,
      staffClaims(),
      JSON.stringify({ scanId, branchId: 'br1', stampId }),
    ),
  );
}

async function logRowsOf(member: string) {
  const result = await doc.send(
    new QueryCommand({
      TableName: tables.logTable,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': `MEMBER#${member}` },
    }),
  );
  return result.Items ?? [];
}

describe('POST /staff/stamp on DynamoDB Local', () => {
  it('adds the first stamp: card, visit and log row', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await scan(member, scanId);
    const result = await stamp(scanId, stampId);
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toMatchObject({
      card: { today: TODAY, stamps: 1, visitedToday: true },
      unlocked: null,
    });
    // GSI1: the member's own history (the admin view in M14).
    expect(await logRowsOf(member)).toMatchObject([
      { action: 'STAMP', stampsAfter: 1, requestId: 'req-test-1' },
    ]);
  });

  it('the same stamp sent again 20 s later: "Stamp added", no 2nd row', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await scan(member, scanId);
    expect((await stamp(scanId, stampId)).statusCode).toBe(200);
    clock = new Date(AT.getTime() + 20_000);
    const again = await stamp(scanId, stampId);
    expect(again.statusCode).toBe(200);
    expect(bodyOf(again)).toMatchObject({ card: { stamps: 1 } });
    expect(await logRowsOf(member)).toHaveLength(1);
  });

  it('a 2nd stamp the same day (new stamp id, new scan) → 409', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await scan(member, scanId);
    expect((await stamp(scanId, stampId)).statusCode).toBe(200);
    const second = fresh();
    await scan(member, second.scanId);
    const result = await stamp(second.scanId, second.stampId);
    expect(result.statusCode).toBe(409);
    expect(bodyOf(result)).toStrictEqual({ error: 'ALREADY_VISITED_TODAY' });
  });

  it('two tablets tap at the same moment: one 200, one 409', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    const two = fresh();
    await scan(member, scanId);
    await scan(member, two.scanId);
    const results = await Promise.all([
      stamp(scanId, stampId),
      stamp(two.scanId, two.stampId),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toStrictEqual([200, 409]);
    expect(await logRowsOf(member)).toHaveLength(1);
  });

  it('the 5th stamp unlocks the topping; sent again it still says so', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await put({
      PK: `MEMBER#${member}`,
      SK: 'CARD',
      cardNo: 1,
      stamps: 4,
      startedOn: '2026-11-01',
      lastVisitOn: '2026-12-10',
      version: 4,
    });
    await scan(member, scanId);
    expect(bodyOf(await stamp(scanId, stampId))).toMatchObject({
      card: { stamps: 5, topping: 'NEXT_VISIT' },
      unlocked: 'TOPPING',
    });
    expect(bodyOf(await stamp(scanId, stampId))).toMatchObject({
      unlocked: 'TOPPING',
    });
  });

  it('a card past its 180 days: reset + stamp, both logged', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await put({
      PK: `MEMBER#${member}`,
      SK: 'CARD',
      cardNo: 1,
      stamps: 8,
      startedOn: '2026-01-01',
      lastVisitOn: addDays(TODAY, -180),
      version: 8,
    });
    await scan(member, scanId);
    const result = await stamp(scanId, stampId);
    expect(bodyOf(result)).toMatchObject({
      card: { stamps: 1, wasReset: false, lastVisitOn: TODAY },
    });
    const actions = (await logRowsOf(member)).map((row) => row.action);
    expect(actions).toStrictEqual(['CARD_RESET', 'STAMP']);
  });

  it('a scan older than 15 minutes → 422, nothing written', async () => {
    clock = AT;
    const { member, scanId, stampId } = fresh();
    await scan(member, scanId, new Date(AT.getTime() - 900_001));
    const result = await stamp(scanId, stampId);
    expect(result.statusCode).toBe(422);
    expect(bodyOf(result)).toStrictEqual({ error: 'SCAN_EXPIRED' });
    expect(await logRowsOf(member)).toHaveLength(0);
  });
});
