// The REAL store adapters (store.ts) against DynamoDB Local (M10.1).
// The fake-table tests in test/lib/store.test.ts check our code; these check
// that DynamoDB itself does what our code expects: the key condition, the
// begins_with query and the conditional Put. M10.3 adds the stamp
// transaction here.

import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { qrGuardItem, type QrScan } from '../src/lib/items';
import {
  createAppStore,
  dynamoGetItem,
  dynamoPutIfNew,
  dynamoQuery,
  dynamoTransactWrite,
  type AppStore,
} from '../src/lib/store';
import {
  createTestTables,
  deleteTestTables,
  localClient,
  localDocumentClient,
  type TestTables,
} from './local-dynamo';

const MEMBER = '01JEMEMBER0000000000000000';
const OTHER_MEMBER = '01JEMEMBER0000000000000009'; // has no card
const NEIGHBOUR = '01JEMEMBER0000000000000008'; // has a card of their own
const STAFF = '01JESTAFF00000000000000000';

const client = localClient();
const doc = localDocumentClient(client);
let tables: TestTables;
let store: AppStore;

beforeAll(async () => {
  tables = await createTestTables(client);
  store = storeFor(tables.appTable);
});

afterAll(async () => {
  // If beforeAll failed there are no tables: don't add a second error.
  if (tables) await deleteTestTables(client, tables);
  client.destroy();
});

/** The real store with the real adapters, on DynamoDB Local. */
function storeFor(appTable: string): AppStore {
  return createAppStore({
    appTable,
    logTable: () => tables.logTable,
    getItem: dynamoGetItem(doc),
    query: dynamoQuery(doc),
    putIfNew: dynamoPutIfNew(doc),
    transactWrite: dynamoTransactWrite(doc),
  });
}

/** Writes test items straight into the App table. */
async function put(...items: Record<string, unknown>[]): Promise<void> {
  for (const item of items) {
    await doc.send(new PutCommand({ TableName: tables.appTable, Item: item }));
  }
}

/** A scan with good values; each test uses its own token id. */
function scan(tokenId: string, fields: Partial<QrScan> = {}): QrScan {
  return {
    tokenId,
    memberId: MEMBER,
    staffId: STAFF,
    branchId: 'br1',
    scannedAt: new Date('2026-12-14T19:31:50.123Z'),
    tokenExpiresAt: new Date('2026-12-14T19:32:30.000Z'),
    ...fields,
  };
}

describe('claimQrToken: the conditional Put on real DynamoDB', () => {
  it('writes the guard once; the same code a second time is refused', async () => {
    const first = scan('Aaaaaaaaaaaaaaa1');
    expect(await store.claimQrToken(first)).toBe(true);
    // Another staff member, another branch: still the same code, so refused.
    expect(
      await store.claimQrToken(
        scan('Aaaaaaaaaaaaaaa1', { staffId: MEMBER, branchId: 'br2' }),
      ),
    ).toBe(false);

    // The stored item is exactly the first scan's guard (not overwritten).
    const stored = await doc.send(
      new GetCommand({
        TableName: tables.appTable,
        Key: { PK: 'QR#Aaaaaaaaaaaaaaa1', SK: 'QR' },
      }),
    );
    expect(stored.Item).toStrictEqual(qrGuardItem(first));
  });

  it('lets exactly ONE of five tablets win when they scan at the same moment', async () => {
    // Promise.all starts all five requests before any of them finishes.
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => store.claimQrToken(scan('Bbbbbbbbbbbbbbb2'))),
    );
    expect(results.filter((won) => won)).toHaveLength(1);
  });

  it('treats different codes as different tickets', async () => {
    expect(await store.claimQrToken(scan('Ccccccccccccccc3'))).toBe(true);
    expect(await store.claimQrToken(scan('Ccccccccccccccc4'))).toBe(true);
  });

  it('throws other errors instead of answering "used before"', async () => {
    // A table that doesn't exist: ResourceNotFoundException, not false.
    const broken = storeFor('RamenApp-missing');
    await expect(
      broken.claimQrToken(scan('Ddddddddddddddd5')),
    ).rejects.toMatchObject({ name: 'ResourceNotFoundException' });
  });
});

describe('getCard: the begins_with query on real DynamoDB', () => {
  it('answers null for a member without a card', async () => {
    expect(await store.getCard(OTHER_MEMBER)).toBeNull();
  });

  it("loads the CARD item and its rewards, not visits or other members' items", async () => {
    const pk = `MEMBER#${MEMBER}`;
    await put(
      {
        PK: pk,
        SK: 'CARD',
        type: 'CARD',
        cardNo: 1,
        stamps: 5,
        startedOn: '2026-12-01',
        lastVisitOn: '2026-12-10',
      },
      {
        PK: pk,
        SK: 'CARD#REWARD#TOPPING',
        type: 'REWARD',
        status: 'READY',
        unlockedOn: '2026-12-10',
      },
      // Not part of the card: a visit (SK doesn't start with CARD) and
      // another member's card (other PK).
      { PK: pk, SK: 'VISIT#2026-12-10', type: 'VISIT', kind: 'STAMP' },
      {
        PK: `MEMBER#${NEIGHBOUR}`,
        SK: 'CARD',
        cardNo: 7,
        stamps: 9,
        startedOn: '2026-01-01',
      },
    );

    expect(await store.getCard(MEMBER)).toStrictEqual({
      cardNo: 1,
      stamps: 5,
      startedOn: '2026-12-01',
      lastVisitOn: '2026-12-10',
      topping: { status: 'READY', unlockedOn: '2026-12-10' },
    });
  });
});

describe('dynamoQuery: what DynamoDB itself sends back', () => {
  it('returns only the CARD… items of that member (parseCard would hide extras)', async () => {
    // Runs after the getCard test above, which wrote 4 items. parseCard
    // ignores a VISIT item anyway, so only the raw answer shows whether the
    // key condition really kept it out.
    const items = await dynamoQuery(doc)(
      tables.appTable,
      `MEMBER#${MEMBER}`,
      'CARD',
    );
    expect(items.map((item) => item.SK).sort()).toStrictEqual([
      'CARD',
      'CARD#REWARD#TOPPING',
    ]);
  });
});

describe('single-item reads on real DynamoDB', () => {
  it('reads CONFIG, a branch and a staff profile; unknown ones are null', async () => {
    const config = {
      toppingAt: 5,
      ramenAt: 10,
      undoSeconds: 120,
      cardInactiveDays: 180,
      resetWarningDays: 30,
      logDays: 60,
      visitDays: 30,
      qrSeconds: 60,
      defaultTimeZone: 'America/Vancouver',
    };
    await put(
      { PK: 'CONFIG', SK: 'RULES', type: 'CONFIG', ...config },
      {
        PK: 'BRANCH#br1',
        SK: 'PROFILE',
        type: 'BRANCH',
        branchId: 'br1',
        name: 'Branch 1',
        timeZone: 'America/Vancouver',
        active: true,
      },
      {
        PK: `STAFF#${STAFF}`,
        SK: 'PROFILE',
        type: 'STAFF',
        userId: STAFF,
        displayName: 'Aki',
        branchIds: ['br1', 'br2'],
      },
    );

    expect(await store.getShopConfig()).toStrictEqual(config);
    expect(await store.getBranch('br1')).toMatchObject({
      name: 'Branch 1',
      active: true,
    });
    expect(await store.getBranch('br9')).toBeNull();
    expect(await store.getStaffProfile(STAFF)).toStrictEqual({
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
    expect(await store.getStaffProfile(MEMBER)).toBeNull();
  });
});
