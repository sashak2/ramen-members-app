import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import type { Key } from '../../src/lib/keys';
import {
  appTableName,
  createAppStore,
  dynamoGetItem,
  dynamoPutIfNew,
  dynamoQuery,
  lazyAppStore,
  type GetItem,
  type PutIfNew,
  type QueryItems,
} from '../../src/lib/store';

// A fake table: items by "PK|SK". It records which keys were read, which
// queries were made and what was written, answers a query like DynamoDB
// (same PK, SK prefix), and writes "if new" like a conditional Put.
function fakeTable(items: Record<string, Record<string, unknown>>) {
  const reads: { tableName: string; key: Key }[] = [];
  const queries: { tableName: string; pk: string; skPrefix: string }[] = [];
  const writes: { tableName: string; item: Record<string, unknown> }[] = [];
  const getItem: GetItem = async (tableName, key) => {
    reads.push({ tableName, key });
    return items[`${key.PK}|${key.SK}`];
  };
  const query: QueryItems = async (tableName, pk, skPrefix) => {
    queries.push({ tableName, pk, skPrefix });
    // Object.entries gives [key, value] pairs; keep the matching ones.
    return Object.entries(items)
      .filter(([k]) => {
        const [itemPk, itemSk] = k.split('|');
        return itemPk === pk && itemSk.startsWith(skPrefix);
      })
      .map(([k, item]) => ({ PK: pk, SK: k.split('|')[1], ...item }));
  };
  const putIfNew: PutIfNew = async (tableName, item) => {
    const k = `${String(item.PK)}|${String(item.SK)}`;
    if (items[k]) return false;
    items[k] = item;
    writes.push({ tableName, item });
    return true;
  };
  const store = (tableName = 't') =>
    createAppStore(tableName, getItem, query, putIfNew);
  return { getItem, query, reads, queries, writes, store };
}

const MEMBER = '01JF0000000000000000000001';

const CONFIG = {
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

describe('createAppStore', () => {
  it('reads CONFIG / RULES from the right table and key', async () => {
    const { store: makeStore, reads } = fakeTable({ 'CONFIG|RULES': CONFIG });
    const store = makeStore('AppTable-test');

    expect(await store.getShopConfig()).toStrictEqual(CONFIG);
    expect(reads).toStrictEqual([
      { tableName: 'AppTable-test', key: { PK: 'CONFIG', SK: 'RULES' } },
    ]);
  });

  it('fails loudly when CONFIG is missing', async () => {
    const store = fakeTable({}).store();
    await expect(store.getShopConfig()).rejects.toThrow('item is missing');
  });

  it('reads a branch', async () => {
    const { store } = fakeTable({
      'BRANCH#br2|PROFILE': {
        branchId: 'br2',
        name: 'Branch 2',
        timeZone: 'America/Vancouver',
        active: false,
      },
    });
    const branch = await store().getBranch('br2');
    expect(branch).toMatchObject({ branchId: 'br2', active: false });
  });

  it('checks the branch item (a broken one throws, never reaches a route)', async () => {
    const { store } = fakeTable({
      'BRANCH#br3|PROFILE': { branchId: 'br3', name: 'Branch 3' }, // no timeZone, no active
    });
    await expect(store().getBranch('br3')).rejects.toThrow('Invalid branch');
  });

  it('answers null for an unknown branch', async () => {
    const store = fakeTable({}).store();
    expect(await store.getBranch('br9')).toBeNull();
  });

  it('never reads with a bad branch id', async () => {
    const { store, reads } = fakeTable({});
    await expect(store().getBranch('br1#X')).rejects.toThrow(
      'Invalid branchId',
    );
    expect(reads).toHaveLength(0);
  });

  it("loads the member's card and rewards with ONE query on their own items", async () => {
    const { store, queries, reads } = fakeTable({
      [`MEMBER#${MEMBER}|CARD`]: {
        cardNo: 1,
        stamps: 5,
        startedOn: '2026-12-01',
        lastVisitOn: '2026-12-10',
      },
      [`MEMBER#${MEMBER}|CARD#REWARD#TOPPING`]: {
        status: 'READY',
        unlockedOn: '2026-12-10',
      },
      // Must NOT be part of the card: another member, and a visit record.
      'MEMBER#01JF0000000000000000000009|CARD': {
        cardNo: 7,
        stamps: 9,
        startedOn: '2026-01-01',
      },
      [`MEMBER#${MEMBER}|VISIT#2026-12-10`]: { kind: 'STAMP' },
    });

    expect(await store('AppTable-test').getCard(MEMBER)).toStrictEqual({
      cardNo: 1,
      stamps: 5,
      startedOn: '2026-12-01',
      lastVisitOn: '2026-12-10',
      topping: { status: 'READY', unlockedOn: '2026-12-10' },
    });
    expect(queries).toStrictEqual([
      { tableName: 'AppTable-test', pk: `MEMBER#${MEMBER}`, skPrefix: 'CARD' },
    ]);
    expect(reads).toHaveLength(0);
  });

  it('answers null for a member with no card yet', async () => {
    expect(await fakeTable({}).store().getCard(MEMBER)).toBeNull();
  });

  it('never queries with a bad user id', async () => {
    const { store, queries } = fakeTable({});
    await expect(store().getCard(`${MEMBER}#X`)).rejects.toThrow(
      'Invalid userId',
    );
    expect(queries).toHaveLength(0);
  });
});

describe('createAppStore: staff profiles (M8.2)', () => {
  const STAFF = '01JF0000000000000000000002';

  it("reads a staff member's profile from STAFF#<id> / PROFILE", async () => {
    const { store, reads } = fakeTable({
      [`STAFF#${STAFF}|PROFILE`]: {
        type: 'STAFF',
        userId: STAFF,
        displayName: 'Aki',
        branchIds: ['br1', 'br2'],
      },
    });
    expect(await store('AppTable-test').getStaffProfile(STAFF)).toStrictEqual({
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
    expect(reads).toStrictEqual([
      {
        tableName: 'AppTable-test',
        key: { PK: `STAFF#${STAFF}`, SK: 'PROFILE' },
      },
    ]);
  });

  it('answers null when there is no profile', async () => {
    expect(await fakeTable({}).store().getStaffProfile(STAFF)).toBeNull();
  });

  it('a broken profile throws (never reaches a route)', async () => {
    const { store } = fakeTable({
      [`STAFF#${STAFF}|PROFILE`]: { displayName: 'Aki', branchIds: [] },
    });
    await expect(store().getStaffProfile(STAFF)).rejects.toThrow(
      'Invalid staff profile',
    );
  });

  it('never reads with a bad user id', async () => {
    const { store, reads } = fakeTable({});
    await expect(store().getStaffProfile(`${STAFF}#X`)).rejects.toThrow(
      'Invalid userId',
    );
    expect(reads).toHaveLength(0);
  });
});

describe('createAppStore: QR guard (M9.2)', () => {
  const STAFF = '01JF0000000000000000000002';
  const scan = {
    tokenId: 'AbCd_EfGh-IjKlMn',
    memberId: MEMBER,
    staffId: STAFF,
    branchId: 'br1',
    scannedAt: new Date('2026-12-14T19:31:50Z'),
    tokenExpiresAt: new Date('2026-12-14T19:32:30Z'),
  };

  it('writes the guard item to the right table on the first scan', async () => {
    const { store, writes } = fakeTable({});
    expect(await store('AppTable-test').claimQrToken(scan)).toBe(true);
    expect(writes).toStrictEqual([
      {
        tableName: 'AppTable-test',
        item: {
          PK: 'QR#AbCd_EfGh-IjKlMn',
          SK: 'QR',
          type: 'QR',
          memberId: MEMBER,
          scannedBy: STAFF,
          branchId: 'br1',
          scannedAt: '2026-12-14T19:31:50.000Z',
          expiresAt: 1797276750 + 60,
        },
      },
    ]);
  });

  it('answers false for a code that was scanned before (nothing written)', async () => {
    const { store, writes } = fakeTable({});
    const shop = store();
    expect(await shop.claimQrToken(scan)).toBe(true);
    // Another tablet, another staff member: still the same code.
    expect(
      await shop.claimQrToken({ ...scan, staffId: MEMBER, branchId: 'br2' }),
    ).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it('never writes with a bad id', async () => {
    const { store, writes } = fakeTable({});
    await expect(
      store().claimQrToken({ ...scan, tokenId: 'AbCd#EfGh-IjKlMn' }),
    ).rejects.toThrow('Invalid QR token id');
    expect(writes).toHaveLength(0);
  });
});

describe('lazyAppStore', () => {
  it('makes the store on first use, then reuses it', () => {
    const before = process.env.APP_TABLE;
    process.env.APP_TABLE = 'AppTable-test';
    try {
      const get = lazyAppStore();
      expect(get()).toBe(get()); // toBe: the very same object
    } finally {
      // Put the setting back as it was, so other tests aren't affected.
      if (before === undefined) delete process.env.APP_TABLE;
      else process.env.APP_TABLE = before;
    }
  });

  it('reads APP_TABLE only when first used (so a handler file can load without it)', () => {
    const before = process.env.APP_TABLE;
    delete process.env.APP_TABLE;
    try {
      const get = lazyAppStore(); // no error yet
      expect(get).toThrow('APP_TABLE is not set');
    } finally {
      if (before !== undefined) process.env.APP_TABLE = before;
    }
  });
});

describe('dynamoGetItem (the AWS adapter)', () => {
  it('sends one GetCommand with the table and key, and returns the Item', async () => {
    // A fake client: only `send` is used, so only `send` is faked.
    const send = vi.fn().mockResolvedValue({ Item: { PK: 'CONFIG' } });
    const client = { send } as unknown as DynamoDBDocumentClient;

    const item = await dynamoGetItem(client)('T', {
      PK: 'CONFIG',
      SK: 'RULES',
    });

    expect(item).toStrictEqual({ PK: 'CONFIG' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input).toStrictEqual({
      TableName: 'T',
      Key: { PK: 'CONFIG', SK: 'RULES' },
    });
  });

  it('returns undefined when there is no item', async () => {
    const client = {
      send: vi.fn().mockResolvedValue({}),
    } as unknown as DynamoDBDocumentClient;
    expect(await dynamoGetItem(client)('T', { PK: 'X', SK: 'Y' })).toBe(
      undefined,
    );
  });
});

describe('dynamoQuery (the AWS adapter)', () => {
  it('sends a consistent Query for PK + sort key prefix, and returns the Items', async () => {
    const send = vi.fn().mockResolvedValue({ Items: [{ SK: 'CARD' }] });
    const client = { send } as unknown as DynamoDBDocumentClient;

    const items = await dynamoQuery(client)('T', 'MEMBER#X', 'CARD');

    expect(items).toStrictEqual([{ SK: 'CARD' }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input).toStrictEqual({
      TableName: 'T',
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': 'MEMBER#X', ':prefix': 'CARD' },
      ConsistentRead: true,
      ExclusiveStartKey: undefined,
    });
  });

  it('asks again from LastEvaluatedKey until DynamoDB has sent everything', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        Items: [{ SK: 'CARD' }],
        LastEvaluatedKey: { SK: 'CARD' },
      })
      .mockResolvedValueOnce({ Items: [{ SK: 'CARD#REWARD#RAMEN' }] });
    const client = { send } as unknown as DynamoDBDocumentClient;

    const items = await dynamoQuery(client)('T', 'MEMBER#X', 'CARD');

    expect(items).toStrictEqual([{ SK: 'CARD' }, { SK: 'CARD#REWARD#RAMEN' }]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].input.ExclusiveStartKey).toStrictEqual({
      SK: 'CARD',
    });
  });

  it('returns an empty list when there are no items', async () => {
    const client = {
      send: vi.fn().mockResolvedValue({}),
    } as unknown as DynamoDBDocumentClient;
    expect(await dynamoQuery(client)('T', 'MEMBER#X', 'CARD')).toStrictEqual(
      [],
    );
  });
});

describe('dynamoPutIfNew (the AWS adapter)', () => {
  const ITEM = { PK: 'QR#x', SK: 'QR', type: 'QR' };

  it('sends one PutCommand that only writes when the key is new', async () => {
    const send = vi.fn().mockResolvedValue({});
    const client = { send } as unknown as DynamoDBDocumentClient;

    expect(await dynamoPutIfNew(client)('T', ITEM)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input).toStrictEqual({
      TableName: 'T',
      Item: ITEM,
      ConditionExpression: 'attribute_not_exists(PK)',
    });
  });

  it('answers false when DynamoDB says the item already exists', async () => {
    const error = Object.assign(new Error('The conditional request failed'), {
      name: 'ConditionalCheckFailedException',
    });
    const client = {
      send: vi.fn().mockRejectedValue(error),
    } as unknown as DynamoDBDocumentClient;
    expect(await dynamoPutIfNew(client)('T', ITEM)).toBe(false);
  });

  it('passes every other error on (e.g. no permission)', async () => {
    const error = Object.assign(new Error('not authorized'), {
      name: 'AccessDeniedException',
    });
    const client = {
      send: vi.fn().mockRejectedValue(error),
    } as unknown as DynamoDBDocumentClient;
    await expect(dynamoPutIfNew(client)('T', ITEM)).rejects.toBe(error);
  });
});

describe('appTableName', () => {
  it('reads APP_TABLE', () => {
    expect(appTableName({ APP_TABLE: 'RamenApp-dev-AppTable' })).toBe(
      'RamenApp-dev-AppTable',
    );
  });

  it('throws when APP_TABLE is not set', () => {
    expect(() => appTableName({})).toThrow('APP_TABLE is not set');
  });
});
