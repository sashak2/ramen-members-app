// Reading the RamenApp table, and the staff API's writes ("ports and adapters"):
//   - AppStore is the PORT: what the routes may ask for, in our own words.
//   - dynamoGetItem, dynamoQuery, dynamoPutIfNew and dynamoTransactWrite are
//     the ADAPTERS: the only parts that talk to AWS.
// Writes: the scan's QR guard (M9.2) and the stamp transaction (M10.3).
// Unit tests pass fakes; api/test-db/ runs the adapters on DynamoDB Local.
// The member function gets the same store, but its IAM role allows no
// writes, so the member API stays read-only even if a bug called one.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Card } from '../domain/card';
import type { LocalDate } from '../domain/local-date';
import {
  parseBranch,
  parseCard,
  parseQrGuard,
  parseShopConfig,
  parseStaffProfile,
  parseStoredCard,
  qrGuardItem,
  type Branch,
  type QrGuard,
  type QrScan,
  type RawItem,
  type ShopConfig,
  type StaffProfile,
  type StoredCard,
} from './items';
import {
  branchKey,
  CARD_PREFIX,
  checkUserId,
  CONFIG_KEY,
  memberPk,
  qrGuardKey,
  staffKey,
  visitKey,
  type Key,
} from './keys';
import {
  stampTransactItems,
  type StampInput,
  type StampPlan,
  type StampTables,
  type TransactItem,
} from './stamp-plan';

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

/**
 * Sends ONE DynamoDB transaction. `token` is its ClientRequestToken: if the
 * SDK has to resend the same request (e.g. the answer was lost), DynamoDB
 * applies it only once.
 */
export type TransactWrite = (
  items: TransactItem[],
  token: string,
) => Promise<TransactOutcome>;

export type TransactOutcome =
  | { ok: true }
  /** Cancelled: one code per item, in order ('None' = that item was fine). */
  | { ok: false; reasons: string[] }
  /** The token was used in the last 10 minutes with DIFFERENT items. */
  | { ok: false; tokenReused: true };

/** A day's VISIT item, as far as the API needs it. */
export interface Visit {
  eventId: string;
  /** The stamp's number on the card; null on a free-ramen visit (M11). */
  stampNo: number | null;
  /** When and by whom (M10.4: "a stamp at 12:41 (by Ken)"); null if missing. */
  at: Date | null;
  staffId: string | null;
}

/** What happened to a stamp transaction, in the route's words. */
export type StampWrite =
  | { ok: true }
  | {
      ok: false;
      /** Which condition failed (several can fail together). */
      guard: boolean;
      visit: boolean;
      card: boolean;
      /** Another transaction was changing the same item at that moment. */
      busy: boolean;
      /** This token was used before with other items (see TransactOutcome). */
      tokenReused: boolean;
    };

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
  /** The scan's QR guard (M10); null = never scanned, or TTL removed it. */
  getQrGuard(scanId: string): Promise<QrGuard | null>;
  /** The card with its version, for the stamp (M10); null = no card yet. */
  getStoredCard(userId: string): Promise<StoredCard | null>;
  /** That day's VISIT (M10); null = no visit that day. */
  getVisit(userId: string, day: LocalDate): Promise<Visit | null>;
  /**
   * Sends the stamp as ONE transaction (M10.3). `token` is the
   * ClientRequestToken (the stamp id, or a variant on a 2nd try).
   */
  writeStamp(
    plan: Extract<StampPlan, { ok: true }>,
    input: Pick<StampInput, 'scanId' | 'staffId' | 'branch' | 'at'>,
    token: string,
  ): Promise<StampWrite>;
}

/** Where the store reads and writes, and how (the adapters). */
export interface StoreSetup {
  appTable: string;
  /**
   * The log table's name, asked for only when a stamp is written: the member
   * function never writes, so it doesn't get LOG_TABLE at all.
   */
  logTable: () => string;
  getItem: GetItem;
  query: QueryItems;
  putIfNew: PutIfNew;
  transactWrite: TransactWrite;
}

export function createAppStore(setup: StoreSetup): AppStore {
  const { appTable: tableName, getItem, query, putIfNew } = setup;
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
    getQrGuard: async (scanId) => {
      const item = await getItem(tableName, qrGuardKey(scanId));
      return item ? parseQrGuard(item) : null;
    },
    getStoredCard: async (userId) =>
      parseStoredCard(await query(tableName, memberPk(userId), CARD_PREFIX)),
    getVisit: async (userId, day) => {
      const item = await getItem(tableName, visitKey(userId, day));
      if (!item) return null;
      if (typeof item.eventId !== 'string') {
        throw new Error('Invalid visit: eventId must be text');
      }
      const at = typeof item.at === 'string' ? new Date(item.at) : null;
      return {
        eventId: item.eventId,
        stampNo: typeof item.stampNo === 'number' ? item.stampNo : null,
        // A broken time or id is left out (null), not trusted.
        at: at && !Number.isNaN(at.getTime()) ? at : null,
        staffId:
          typeof item.staffId === 'string' && isUserId(item.staffId)
            ? item.staffId
            : null,
      };
    },
    writeStamp: async (plan, input, token) => {
      const tables: StampTables = {
        appTable: tableName,
        logTable: setup.logTable(),
      };
      const outcome = await setup.transactWrite(
        stampTransactItems(plan, input, tables),
        token,
      );
      if (outcome.ok) return { ok: true };
      if ('tokenReused' in outcome) {
        return {
          ok: false,
          guard: false,
          visit: false,
          card: false,
          busy: false,
          tokenReused: true,
        };
      }
      // The order of stampTransactItems: 0 guard, 1 VISIT, 2 CARD, then the
      // reward and log rows (those have no conditions).
      const [guard, visit, card] = outcome.reasons;
      return {
        ok: false,
        guard: guard === 'ConditionalCheckFailed',
        visit: visit === 'ConditionalCheckFailed',
        card: card === 'ConditionalCheckFailed',
        busy: outcome.reasons.includes('TransactionConflict'),
        tokenReused: false,
      };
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
 * The real transaction. TransactWriteItems applies every item or none.
 * A cancelled transaction (a condition failed, or another transaction was
 * changing the same item) is an ANSWER, not a crash: it comes back as
 * `reasons`, one per item, so the route can say what went wrong.
 */
export function dynamoTransactWrite(
  client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): TransactWrite {
  return async (items, token) => {
    try {
      await client.send(
        new TransactWriteCommand({
          TransactItems: items,
          ClientRequestToken: token,
        }),
      );
      return { ok: true };
    } catch (error) {
      const e = error as {
        name?: unknown;
        CancellationReasons?: { Code?: string }[];
      };
      if (e.name === 'TransactionCanceledException' && e.CancellationReasons) {
        return {
          ok: false,
          reasons: e.CancellationReasons.map((r) => r.Code ?? 'Unknown'),
        };
      }
      if (e.name === 'IdempotentParameterMismatchException') {
        return { ok: false, tokenReused: true };
      }
      throw error; // throttling, no permission, a bug in the items…
    }
  };
}

/**
 * The real store for a Lambda function, made on first use and then reused by
 * later requests in the same container. Made lazily (not when the file
 * loads), so tests can import a handler without APP_TABLE being set.
 * One DynamoDB client serves all four adapters. (Moved here from member.ts in
 * M8.2, so the staff function uses the same code.)
 */
export function lazyAppStore(): () => AppStore {
  let store: AppStore | undefined;
  return () => {
    if (!store) {
      const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
      store = createAppStore({
        appTable: appTableName(),
        logTable: () => logTableName(),
        getItem: dynamoGetItem(client),
        query: dynamoQuery(client),
        putIfNew: dynamoPutIfNew(client),
        transactWrite: dynamoTransactWrite(client),
      });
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

function isUserId(value: string): boolean {
  try {
    checkUserId(value);
    return true;
  } catch {
    return false;
  }
}

/** The log table's name (set by CDK on the staff function only, M10.3). */
export function logTableName(env = process.env): string {
  const name = env.LOG_TABLE;
  if (!name) throw new Error('LOG_TABLE is not set');
  return name;
}
