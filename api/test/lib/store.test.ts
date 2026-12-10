import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import type { Key } from '../../src/lib/keys';
import {
  appTableName,
  createAppStore,
  dynamoGetItem,
  type GetItem,
} from '../../src/lib/store';

// A fake table: items by "PK|SK". It records which keys were read.
function fakeTable(items: Record<string, Record<string, unknown>>) {
  const reads: { tableName: string; key: Key }[] = [];
  const getItem: GetItem = async (tableName, key) => {
    reads.push({ tableName, key });
    return items[`${key.PK}|${key.SK}`];
  };
  return { getItem, reads };
}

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
    const { getItem, reads } = fakeTable({ 'CONFIG|RULES': CONFIG });
    const store = createAppStore('AppTable-test', getItem);

    expect(await store.getShopConfig()).toStrictEqual(CONFIG);
    expect(reads).toStrictEqual([
      { tableName: 'AppTable-test', key: { PK: 'CONFIG', SK: 'RULES' } },
    ]);
  });

  it('fails loudly when CONFIG is missing', async () => {
    const store = createAppStore('t', fakeTable({}).getItem);
    await expect(store.getShopConfig()).rejects.toThrow('item is missing');
  });

  it('reads a branch', async () => {
    const { getItem } = fakeTable({
      'BRANCH#br2|PROFILE': {
        branchId: 'br2',
        name: 'Branch 2',
        timeZone: 'America/Vancouver',
        active: false,
      },
    });
    const branch = await createAppStore('t', getItem).getBranch('br2');
    expect(branch).toMatchObject({ branchId: 'br2', active: false });
  });

  it('checks the branch item (a broken one throws, never reaches a route)', async () => {
    const { getItem } = fakeTable({
      'BRANCH#br3|PROFILE': { branchId: 'br3', name: 'Branch 3' }, // no timeZone, no active
    });
    await expect(createAppStore('t', getItem).getBranch('br3')).rejects.toThrow(
      'Invalid branch',
    );
  });

  it('answers null for an unknown branch', async () => {
    const store = createAppStore('t', fakeTable({}).getItem);
    expect(await store.getBranch('br9')).toBeNull();
  });

  it('never reads with a bad branch id', async () => {
    const { getItem, reads } = fakeTable({});
    const store = createAppStore('t', getItem);
    await expect(store.getBranch('br1#X')).rejects.toThrow('Invalid branchId');
    expect(reads).toHaveLength(0);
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
