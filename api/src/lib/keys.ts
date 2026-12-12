// The DynamoDB keys of the data model (whiteboard, "Data model v1"), built in
// ONE place so a typo can't create a second, different key for the same thing.
// Every builder checks its input first: an id containing "#" could otherwise
// point at another item (e.g. a userId of "X#CARD"), so bad input throws.

import type { RewardKind } from '../domain/card';
import { isLocalDate, type LocalDate } from '../domain/local-date';

/** The two key fields every item in both tables has. */
export interface Key {
  PK: string;
  SK: string;
}

// Our ids: a ULID (26 letters and digits) and a short branch code like "br1".
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const BRANCH_ID = /^[a-z0-9-]{1,20}$/;
// A QR token's random id (M7): 12 random bytes written as 16 base64url
// characters (letters, digits, "-" and "_"; never "#").
const QR_TOKEN_ID = /^[A-Za-z0-9_-]{16}$/;

function check(ok: boolean, what: string, value: string): void {
  // JSON.stringify shows the value in quotes, so empty text is visible too.
  if (!ok) throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
}

export function checkUserId(userId: string): string {
  check(ULID.test(userId), 'userId', userId);
  return userId;
}

export function checkBranchId(branchId: string): string {
  check(BRANCH_ID.test(branchId), 'branchId', branchId);
  return branchId;
}

export function checkQrTokenId(tokenId: string): string {
  check(QR_TOKEN_ID.test(tokenId), 'QR token id', tokenId);
  return tokenId;
}

// ----- RamenApp table -----

/** The partition key of everything that belongs to one member. */
export function memberPk(userId: string): string {
  return `MEMBER#${checkUserId(userId)}`;
}

/** The sort key prefix that loads the card AND its rewards in one Query. */
export const CARD_PREFIX = 'CARD';

export function cardKey(userId: string): Key {
  return { PK: memberPk(userId), SK: CARD_PREFIX };
}

export function rewardKey(userId: string, kind: RewardKind): Key {
  return { PK: memberPk(userId), SK: `${CARD_PREFIX}#REWARD#${kind}` };
}

export function visitKey(userId: string, date: LocalDate): Key {
  check(isLocalDate(date), 'date', date);
  return { PK: memberPk(userId), SK: `VISIT#${date}` };
}

export function staffKey(userId: string): Key {
  return { PK: `STAFF#${checkUserId(userId)}`, SK: 'PROFILE' };
}

export function branchKey(branchId: string): Key {
  return { PK: `BRANCH#${checkBranchId(branchId)}`, SK: 'PROFILE' };
}

/**
 * The single-use guard for one QR token ("used tickets"): the staff scan
 * (M9) writes it only if it doesn't exist yet, so a QR code works once.
 */
export function qrGuardKey(tokenId: string): Key {
  return { PK: `QR#${checkQrTokenId(tokenId)}`, SK: 'QR' };
}

/** The shop's rules (one item). `as const` keeps the exact texts as types. */
export const CONFIG_KEY = { PK: 'CONFIG', SK: 'RULES' } as const;

// ----- RamenLog table -----

/**
 * A log row's key: PK = the branch's local day, SK = UTC time + event id,
 * so a day's rows sort by time and two rows in the same millisecond differ.
 */
export function logKey(day: LocalDate, at: Date, eventId: string): Key {
  check(isLocalDate(day), 'date', day);
  check(ULID.test(eventId), 'eventId', eventId);
  return { PK: `DAY#${day}`, SK: `${at.toISOString()}#${eventId}` };
}
