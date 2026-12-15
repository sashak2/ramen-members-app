// Add stamp (M10): from "this member's card as we read it" to "exactly
// these writes, all or nothing". Pure code: no AWS call here. The store
// (M10.3) sends the result as ONE DynamoDB transaction (TransactWriteItems).
//
// Order of the rules (data model + M3):
//   1. the 180-day inactivity reset (saved first, with a CARD_RESET log row)
//   2. addStamp: one a day at any branch; a full card gets no stamp
//   3. the writes: QR guard check, VISIT, CARD, REWARD at 5 / 10, log rows

import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import {
  addStamp,
  emptyCard,
  type Card,
  type RewardKind,
} from '../domain/card';
import { checkInactivityReset } from '../domain/card-reset';
import { localDate, type LocalDate } from '../domain/local-date';
import type { RawItem, ShopConfig, StoredCard } from './items';
import {
  cardKey,
  checkBranchId,
  checkUserId,
  logKey,
  memberPk,
  qrGuardKey,
  rewardKey,
  visitKey,
  type Key,
} from './keys';
import { SCAN_SESSION_SECONDS } from './stamp';

const DAY_SECONDS = 24 * 60 * 60;

/** Everything the plan needs; the route (M10.3) collects it. */
export interface StampInput {
  /** From the QR guard (checkScanSession), never from the tablet. */
  memberId: string;
  staffId: string;
  branch: { branchId: string; timeZone: string };
  /** The scan (QR token id) this stamp belongs to. */
  scanId: string;
  /** The tablet's id for this tap: the stamp's event id. */
  stampId: string;
  /** A new id for the CARD_RESET log row (used only if the card resets). */
  resetEventId: string;
  /** API Gateway's request id: links a log row to CloudWatch. */
  requestId: string;
  /** One clock reading for the whole stamp. */
  at: Date;
  config: ShopConfig;
  /** The card as read (null = new member, no CARD item yet). */
  stored: StoredCard | null;
}

/** The CARD write: an update that only works on the version we read. */
export interface CardUpdate {
  key: Key;
  /** null = there must be no CARD item yet (the first stamp creates it). */
  expectedVersion: number | null;
  memberId: string;
  card: Card & { lastVisitOn: LocalDate }; // after a stamp there always is one
  version: number;
  updatedAt: string;
}

export type StampPlan =
  | { ok: false; reason: 'ALREADY_VISITED_TODAY' | 'CARD_FULL' }
  | {
      ok: true;
      today: LocalDate;
      /** The card after the stamp (for the answer to the tablet). */
      card: Card;
      unlocked?: RewardKind;
      /** Set when this stamp came with the 180-day reset. */
      reset?: { stamps: number; rewards: RewardKind[] };
      visit: RawItem;
      cardUpdate: CardUpdate;
      reward?: RawItem;
      /** CARD_RESET (if any) first, then STAMP. */
      logRows: RawItem[];
    };

/** Works out the stamp. Doesn't write anything. */
export function planStamp(input: StampInput): StampPlan {
  const { at, config } = input;
  // "Today" at the tablet's branch, like the scan (M9).
  const today = localDate(at, input.branch.timeZone);
  const loaded = input.stored?.card ?? emptyCard(today);

  // 1. The reset is checked first, like on every card read (M3).
  const resetCheck = checkInactivityReset(loaded, today, config);
  const before = resetCheck.card;

  // 2. The stamp itself (one a day, full card).
  const stamped = addStamp(before, today, config);
  if (!stamped.ok) return { ok: false, reason: stamped.reason };
  const after = stamped.card;
  // addStamp always sets lastVisitOn = today; this tells TypeScript so.
  const lastVisitOn = after.lastVisitOn ?? today;

  const common = {
    memberId: checkUserId(input.memberId),
    staffId: checkUserId(input.staffId),
    branchId: checkBranchId(input.branch.branchId),
  };
  const atText = at.toISOString();

  const logRows: RawItem[] = [];
  if (resetCheck.reset) {
    logRows.push(
      logRow({
        // 1 ms earlier, so the day's log lists the reset before its stamp
        // (rows sort by time, then by event id).
        at: new Date(at.getTime() - 1),
        day: today,
        eventId: input.resetEventId,
        action: 'CARD_RESET',
        ...common,
        requestId: input.requestId,
        logDays: config.logDays,
        fields: {
          cardNo: loaded.cardNo,
          stampsBefore: resetCheck.lost.stamps,
          stampsAfter: 0,
          // Left out when nothing was lost (data model: no empty fields).
          ...(resetCheck.lost.rewards.length > 0
            ? { lostRewards: resetCheck.lost.rewards }
            : {}),
        },
      }),
    );
  }
  logRows.push(
    logRow({
      at,
      day: today,
      eventId: input.stampId,
      action: 'STAMP',
      ...common,
      requestId: input.requestId,
      logDays: config.logDays,
      fields: {
        cardNo: after.cardNo,
        stampsBefore: before.stamps,
        stampsAfter: after.stamps,
        ...(stamped.unlocked ? { unlocked: stamped.unlocked } : {}),
      },
    }),
  );

  // The VISIT item blocks a 2nd stamp today at ANY branch (its Put only
  // works if it doesn't exist). lastVisitBefore (M10 decision 4) lets stamp
  // Undo (M12) put the card's 180-day date back exactly.
  const visit: RawItem = {
    ...visitKey(common.memberId, today),
    type: 'VISIT',
    memberId: common.memberId,
    visitOn: today,
    kind: 'STAMP',
    branchId: common.branchId,
    cardNo: after.cardNo,
    stampNo: after.stamps,
    eventId: checkUserId(input.stampId),
    staffId: common.staffId,
    at: atText,
    ...(before.lastVisitOn ? { lastVisitBefore: before.lastVisitOn } : {}),
    expiresAt: unixSeconds(at) + config.visitDays * DAY_SECONDS,
  };

  const reward: RawItem | undefined = stamped.unlocked
    ? {
        ...rewardKey(common.memberId, stamped.unlocked),
        type: 'REWARD',
        memberId: common.memberId,
        cardNo: after.cardNo,
        reward: stamped.unlocked,
        status: 'READY',
        unlockedOn: today,
        unlockEventId: input.stampId,
        createdAt: atText,
      }
    : undefined;

  return {
    ok: true,
    today,
    card: after,
    ...(stamped.unlocked ? { unlocked: stamped.unlocked } : {}),
    ...(resetCheck.reset ? { reset: resetCheck.lost } : {}),
    visit,
    cardUpdate: {
      key: cardKey(common.memberId),
      expectedVersion: input.stored ? input.stored.version : null,
      memberId: common.memberId,
      card: { ...after, lastVisitOn },
      version: (input.stored?.version ?? 0) + 1,
      updatedAt: atText,
    },
    ...(reward ? { reward } : {}),
    logRows,
  };
}

interface LogRowInput {
  at: Date;
  day: LocalDate;
  eventId: string;
  action: 'STAMP' | 'CARD_RESET';
  memberId: string;
  staffId: string;
  branchId: string;
  requestId: string;
  logDays: number;
  fields: RawItem;
}

/** One RamenLog row (data model "RamenLog: every attribute"). */
function logRow(row: LogRowInput): RawItem {
  const key = logKey(row.day, row.at, row.eventId);
  return {
    ...key,
    eventId: row.eventId,
    at: row.at.toISOString(),
    day: row.day,
    action: row.action,
    memberId: row.memberId,
    staffId: row.staffId,
    branchId: row.branchId,
    ...row.fields,
    requestId: row.requestId,
    // GSI1: one member's history, sorted like the day's rows.
    GSI1PK: memberPk(row.memberId),
    GSI1SK: key.SK,
    expiresAt: unixSeconds(row.at) + row.logDays * DAY_SECONDS,
  };
}

/** Whole Unix seconds, never earlier than the time itself (TTL reads numbers). */
function unixSeconds(at: Date): number {
  return Math.ceil(at.getTime() / 1000);
}

/** The table names, from the function's environment (M10.3). */
export interface StampTables {
  appTable: string;
  logTable: string;
}

// The item type the Document client takes in a transaction.
export type TransactItem = NonNullable<
  TransactWriteCommandInput['TransactItems']
>[number];

/**
 * The plan as ONE DynamoDB transaction: every item below is written, or none
 * is (if any condition fails, DynamoDB cancels them all).
 *   1. ConditionCheck: the QR guard is still this staff's recent scan here
 *   2. Put VISIT only if there is none today      → one stamp a day
 *   3. Update CARD only if its version is unchanged → no lost update
 *   4. Put REWARD (only at 5 / 10)
 *   5. Put the log row(s) into RamenLog           → same transaction
 */
export function stampTransactItems(
  plan: Extract<StampPlan, { ok: true }>,
  input: Pick<StampInput, 'scanId' | 'staffId' | 'branch' | 'at'>,
  tables: StampTables,
): TransactItem[] {
  const items: TransactItem[] = [
    {
      ConditionCheck: {
        TableName: tables.appTable,
        Key: qrGuardKey(input.scanId),
        // A missing guard fails too: comparisons with a missing field are false.
        ConditionExpression:
          '#scannedBy = :staffId AND #branchId = :branchId AND #scannedAt >= :since',
        ExpressionAttributeNames: {
          '#scannedBy': 'scannedBy',
          '#branchId': 'branchId',
          '#scannedAt': 'scannedAt',
        },
        ExpressionAttributeValues: {
          ':staffId': input.staffId,
          ':branchId': input.branch.branchId,
          // ISO texts in the same format sort like the times they show.
          ':since': new Date(
            input.at.getTime() - SCAN_SESSION_SECONDS * 1000,
          ).toISOString(),
        },
      },
    },
    {
      Put: {
        TableName: tables.appTable,
        Item: plan.visit,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
    {
      Update: {
        TableName: tables.appTable,
        ...cardUpdateExpression(plan.cardUpdate),
      },
    },
  ];
  if (plan.reward) {
    items.push({ Put: { TableName: tables.appTable, Item: plan.reward } });
  }
  for (const row of plan.logRows) {
    items.push({ Put: { TableName: tables.logTable, Item: row } });
  }
  return items;
}

/**
 * The CARD write as an UpdateItem. An update (not a Put) keeps fields this
 * step doesn't know about (e.g. createdAt, or M11's copy for Undo).
 * Every name goes through ExpressionAttributeNames (#name), so DynamoDB's
 * reserved words (it has hundreds) can never clash with our field names.
 */
export function cardUpdateExpression(update: CardUpdate) {
  const { card } = update;
  const names: Record<string, string> = {
    '#type': 'type',
    '#memberId': 'memberId',
    '#cardNo': 'cardNo',
    '#stamps': 'stamps',
    '#startedOn': 'startedOn',
    '#lastVisitOn': 'lastVisitOn',
    '#version': 'version',
    '#updatedAt': 'updatedAt',
    '#createdAt': 'createdAt',
  };
  const values: Record<string, unknown> = {
    ':type': 'CARD',
    ':memberId': update.memberId,
    ':cardNo': card.cardNo,
    ':stamps': card.stamps,
    ':startedOn': card.startedOn,
    ':lastVisitOn': card.lastVisitOn,
    ':version': update.version,
    ':at': update.updatedAt,
  };

  // The optimistic lock: who read which version.
  let condition: string;
  if (update.expectedVersion === null) {
    condition = 'attribute_not_exists(PK)'; // the first stamp creates the card
  } else if (update.expectedVersion === 0) {
    condition = 'attribute_exists(PK) AND attribute_not_exists(#version)';
  } else {
    condition = '#version = :expected';
    values[':expected'] = update.expectedVersion;
  }

  return {
    Key: update.key,
    UpdateExpression:
      'SET #type = :type, #memberId = :memberId, #cardNo = :cardNo, ' +
      '#stamps = :stamps, #startedOn = :startedOn, #lastVisitOn = :lastVisitOn, ' +
      '#version = :version, #updatedAt = :at, ' +
      '#createdAt = if_not_exists(#createdAt, :at)',
    ConditionExpression: condition,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
}
