// Reading the RamenApp table ("ports and adapters"):
//   - AppStore is the PORT: what the routes may ask for, in our own words.
//   - dynamoGetItem is the ADAPTER: the only part that talks to AWS.
// Tests pass a fake getItem, so they need no AWS; M10 adds DynamoDB Local
// for the write transactions.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  parseBranch,
  parseShopConfig,
  type Branch,
  type RawItem,
  type ShopConfig,
} from './items';
import { branchKey, CONFIG_KEY, type Key } from './keys';

/** Reads one item by its key; undefined = no such item. */
export type GetItem = (
  tableName: string,
  key: Key,
) => Promise<RawItem | undefined>;

/** What the API reads from the RamenApp table (M6+ adds the card). */
export interface AppStore {
  getShopConfig(): Promise<ShopConfig>;
  /** null = no such branch (e.g. a tablet set up for a deleted branch). */
  getBranch(branchId: string): Promise<Branch | null>;
}

export function createAppStore(tableName: string, getItem: GetItem): AppStore {
  return {
    getShopConfig: async () =>
      parseShopConfig(await getItem(tableName, CONFIG_KEY)),
    getBranch: async (branchId) => {
      const item = await getItem(tableName, branchKey(branchId));
      return item ? parseBranch(item) : null;
    },
  };
}

/**
 * The real getItem. The "Document" client turns DynamoDB's typed format
 * ({ "S": "br1" }, { "N": "5" }) into plain JavaScript values ("br1", 5).
 * One client per Lambda container: it's made once, outside the handler, and
 * reused by every request (faster than a new connection each time).
 */
export function dynamoGetItem(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): GetItem {
  return async (tableName, key) => {
    const result = await client.send(
      new GetCommand({ TableName: tableName, Key: key }),
    );
    return result.Item;
  };
}

/** The table name from the function's environment (set by CDK). */
export function appTableName(env = process.env): string {
  const name = env.APP_TABLE;
  if (!name) throw new Error('APP_TABLE is not set');
  return name;
}
