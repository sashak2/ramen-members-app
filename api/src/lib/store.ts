// Reading (and, since M9.2, one small write to) the RamenApp table
// ("ports and adapters"):
//   - AppStore is the PORT: what the routes may ask for, in our own words.
//   - dynamoGetItem, dynamoQuery and dynamoPutIfNew are the ADAPTERS: the
//     only parts that talk to AWS.
// Tests pass fakes, so they need no AWS; M10 adds DynamoDB Local for the
// write transactions.
// The member function gets the same store, but its IAM role has no
// PutItem, so the member API stays read-only even if a bug called the write.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Card } from '../domain/card';
import {
  parseBranch,
  parseCard,
  parseShopConfig,
  parseStaffProfile,
  qrGuardItem,
  type Branch,
  type QrScan,
  type RawItem,
  type ShopConfig,
  type StaffProfile,
} from './items';
import {
  branchKey,
  CARD_PREFIX,
  CONFIG_KEY,
  memberPk,
  staffKey,
  type Key,
} from './keys';

/** Reads one item by its key; undefined = no such item. */
export type GetItem = (
  tableName: string,
  key: Key,
) => Promise<RawItem | undefined>;

/** Reads all items of one partition key whose sort key starts with a prefix. */
export type QueryItems = (
  tableName: string,
  pk: string,
  skPrefix: string,
) => Promise<RawItem[]>;

/**
 * Writes an item only if no item with the same key exists yet.
 * true = written; false = an item was already there (nothing changed).
 */
export type PutIfNew = (tableName: string, item: RawItem) => Promise<boolean>;

/** What the API reads from (and writes to) the RamenApp table. */
export interface AppStore {
  getShopConfig(): Promise<ShopConfig>;
  /** null = no such branch (e.g. a tablet set up for a deleted branch). */
  getBranch(branchId: string): Promise<Branch | null>;
  /** The member's card with its rewards; null = no card yet (M6). */
  getCard(userId: string): Promise<Card | null>;
  /** A staff member's profile (M8); null = not set up by add-staff yet. */
  getStaffProfile(userId: string): Promise<StaffProfile | null>;
  /**
   * Records one scan of a QR code (M9.2): writes its QR#<tokenId> guard if
   * this code was never scanned. true = first scan; false = used before.
   */
  claimQrToken(scan: QrScan): Promise<boolean>;
}

export function createAppStore(
  tableName: string,
  getItem: GetItem,
  query: QueryItems,
  putIfNew: PutIfNew,
): AppStore {
  return {
    getShopConfig: async () =>
      parseShopConfig(await getItem(tableName, CONFIG_KEY)),
    getBranch: async (branchId) => {
      const item = await getItem(tableName, branchKey(branchId));
      return item ? parseBranch(item) : null;
    },
    // ONE Query loads the card and its rewards (data model: "get card").
    // memberPk() checks the id first, so a bad id never reaches DynamoDB.
    getCard: async (userId) =>
      parseCard(await query(tableName, memberPk(userId), CARD_PREFIX)),
    // staffKey() checks the id first, like memberPk().
    getStaffProfile: async (userId) => {
      const item = await getItem(tableName, staffKey(userId));
      return item ? parseStaffProfile(item) : null;
    },
    // qrGuardItem() checks every id first, like the key builders.
    claimQrToken: async (scan) => putIfNew(tableName, qrGuardItem(scan)),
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

/**
 * The real query. `begins_with` on the sort key: 'CARD' matches CARD,
 * CARD#REWARD#TOPPING and CARD#REWARD#RAMEN, but not VISIT#… items.
 * ConsistentRead: right after a stamp, the member sees the new stamp, not a
 * copy from a second ago (costs one read unit instead of half; still cents).
 */
export function dynamoQuery(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): QueryItems {
  return async (tableName, pk, skPrefix) => {
    const items: RawItem[] = [];
    // A Query returns at most 1 MB per call; LastEvaluatedKey says "there is
    // more, ask again from here". A card is tiny, but the loop makes it
    // correct for any size.
    let startKey: Record<string, unknown> | undefined;
    do {
      const result = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': pk, ':prefix': skPrefix },
          ConsistentRead: true,
          ExclusiveStartKey: startKey,
        }),
      );
      items.push(...(result.Items ?? []));
      startKey = result.LastEvaluatedKey;
    } while (startKey);
    return items;
  };
}

/**
 * The real "write if new": a PutItem with a CONDITION. DynamoDB checks
 * `attribute_not_exists(PK)` and writes in one step, so two tablets scanning
 * the same code at the same moment can't both win: exactly one write
 * succeeds, the other gets ConditionalCheckFailedException.
 * (An expired guard that TTL hasn't deleted yet still counts as "exists":
 * fine, because its QR code has expired too.)
 */
export function dynamoPutIfNew(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): PutIfNew {
  return async (tableName, item) => {
    try {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return true;
    } catch (error) {
      // Checked by name, so it works whichever copy of the SDK made the error.
      if (
        (error as { name?: unknown }).name === 'ConditionalCheckFailedException'
      ) {
        return false;
      }
      throw error; // anything else (throttling, no permission…) is a real error
    }
  };
}

/**
 * The real store for a Lambda function, made on first use and then reused by
 * later requests in the same container. Made lazily (not when the file
 * loads), so tests can import a handler without APP_TABLE being set.
 * One DynamoDB client serves all three adapters. (Moved here from member.ts in
 * M8.2, so the staff function uses the same code.)
 */
export function lazyAppStore(): () => AppStore {
  let store: AppStore | undefined;
  return () => {
    if (!store) {
      const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
      store = createAppStore(
        appTableName(),
        dynamoGetItem(client),
        dynamoQuery(client),
        dynamoPutIfNew(client),
      );
    }
    return store;
  };
}

/** The table name from the function's environment (set by CDK). */
export function appTableName(env = process.env): string {
  const name = env.APP_TABLE;
  if (!name) throw new Error('APP_TABLE is not set');
  return name;
}
