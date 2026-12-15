// Turns raw DynamoDB items into checked TypeScript objects.
// Data in a table isn't checked by TypeScript: someone can type a wrong value
// in the console, or an item can be missing a field. So every field is
// checked here, once, and a broken item throws a clear error instead of
// quietly giving wrong rewards at the counter.

import type { Card, Reward, RewardKind } from '../domain/card';
import { isLocalDate, type LocalDate } from '../domain/local-date';
import { assertValidRules, type Rules } from '../domain/rules';
import {
  CARD_PREFIX,
  checkBranchId,
  checkUserId,
  qrGuardKey,
  staffKey,
} from './keys';
import { SCAN_SESSION_SECONDS } from './stamp';

/**
 * The CONFIG / RULES item. `extends Rules` = everything in Rules, plus these
 * fields, which the API needs but the business rules (M3) don't.
 */
export interface ShopConfig extends Rules {
  /** Days a log row is kept (its expiresAt). */
  logDays: number;
  /** Days a VISIT record is kept. */
  visitDays: number;
  /** Seconds a QR code is valid (M7). */
  qrSeconds: number;
  /** Time zone for a branch without its own, e.g. 'America/Vancouver'. */
  defaultTimeZone: string;
}

/** A BRANCH#<id> / PROFILE item. */
export interface Branch {
  branchId: string;
  name: string;
  timeZone: string;
  /** false = closed: staff can't choose it on the tablet. */
  active: boolean;
}

/**
 * A STAFF#<userId> / PROFILE item (M8): what the staff screens and the log
 * show about a staff member. Written by the add-staff script on the laptop.
 */
export interface StaffProfile {
  /** First name only (privacy plan), shown on the tablet and in the admin log. */
  displayName: string;
  /** The branches this person works at, e.g. ['br1', 'br2']. */
  branchIds: string[];
}

/** A raw item: field names to values we haven't checked yet. */
export type RawItem = Record<string, unknown>;

/** Collects problems, so one error message lists all of them. */
class Problems {
  readonly list: string[] = [];

  wholeNumber(item: RawItem, name: string): number {
    const value = item[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      this.list.push(`${name} must be a whole number of 1 or more`);
      return 0;
    }
    return value;
  }

  text(item: RawItem, name: string): string {
    const value = item[name];
    if (typeof value !== 'string' || value.trim() === '') {
      this.list.push(`${name} must be text`);
      return '';
    }
    return value;
  }

  timeZone(item: RawItem, name: string): string {
    const value = this.text(item, name);
    if (value && !isTimeZone(value)) {
      this.list.push(`${name} is not a known time zone`);
    }
    return value;
  }

  /** A count that can be 0, like stamps. */
  count(item: RawItem, name: string): number {
    const value = item[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      this.list.push(`${name} must be a whole number of 0 or more`);
      return 0;
    }
    return value;
  }

  date(item: RawItem, name: string): LocalDate {
    const value = item[name];
    if (typeof value !== 'string' || !isLocalDate(value)) {
      this.list.push(`${name} must be a date like 2026-12-11`);
      return '';
    }
    return value;
  }

  /** A date that may be missing. `undefined` in the return type = "missing". */
  optionalDate(item: RawItem, name: string): LocalDate | undefined {
    return item[name] === undefined ? undefined : this.date(item, name);
  }

  /**
   * One of a fixed list of texts. `<T extends string>` is a GENERIC: T is a
   * type the caller chooses by passing the list, so oneOf(item, 'status',
   * ['READY', 'USED']) returns the type 'READY' | 'USED', not just string.
   */
  oneOf<T extends string>(
    item: RawItem,
    name: string,
    allowed: readonly T[],
  ): T {
    const value = item[name];
    // `as T` tells TypeScript "trust me": safe here, because includes() checked it.
    if (typeof value === 'string' && allowed.includes(value as T)) {
      return value as T;
    }
    this.list.push(`${name} must be one of ${allowed.join(', ')}`);
    return allowed[0];
  }

  yesNo(item: RawItem, name: string): boolean {
    const value = item[name];
    if (typeof value !== 'boolean') {
      this.list.push(`${name} must be true or false`);
      return false;
    }
    return value;
  }

  throwIfAny(what: string): void {
    if (this.list.length > 0) {
      throw new Error(`Invalid ${what}: ${this.list.join('; ')}`);
    }
  }
}

/** True for a time zone name Node knows, like 'America/Vancouver'. */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false; // Intl throws a RangeError for an unknown time zone
  }
}

/** Checks the CONFIG / RULES item. Throws if it's missing or broken. */
export function parseShopConfig(item: RawItem | undefined): ShopConfig {
  if (!item) {
    throw new Error('CONFIG / RULES item is missing (seeded on deploy, M4.5)');
  }
  const p = new Problems();
  // Pick the Rules fields one by one: the item has more fields (and PK / SK),
  // and assertValidRules checks every field of what it's given.
  const rules: Rules = {
    toppingAt: p.wholeNumber(item, 'toppingAt'),
    ramenAt: p.wholeNumber(item, 'ramenAt'),
    undoSeconds: p.wholeNumber(item, 'undoSeconds'),
    cardInactiveDays: p.wholeNumber(item, 'cardInactiveDays'),
    resetWarningDays: p.wholeNumber(item, 'resetWarningDays'),
  };
  const config: ShopConfig = {
    ...rules,
    logDays: p.wholeNumber(item, 'logDays'),
    visitDays: p.wholeNumber(item, 'visitDays'),
    qrSeconds: p.wholeNumber(item, 'qrSeconds'),
    defaultTimeZone: p.timeZone(item, 'defaultTimeZone'),
  };
  p.throwIfAny('CONFIG / RULES');
  assertValidRules(rules); // the business checks from M3 (topping before ramen, …)
  return config;
}

/** Checks a branch item. Throws if it's broken (a missing branch is the caller's case). */
export function parseBranch(item: RawItem): Branch {
  const p = new Problems();
  const branch: Branch = {
    branchId: p.text(item, 'branchId'),
    name: p.text(item, 'name'),
    timeZone: p.timeZone(item, 'timeZone'),
    active: p.yesNo(item, 'active'),
  };
  p.throwIfAny('branch');
  checkBranchId(branch.branchId);
  return branch;
}

// The sort keys of a member's card items (data model v1).
const CARD_SK = CARD_PREFIX;
const REWARD_SKS: Record<string, RewardKind> = {
  [`${CARD_PREFIX}#REWARD#TOPPING`]: 'TOPPING',
  [`${CARD_PREFIX}#REWARD#RAMEN`]: 'RAMEN',
};

/**
 * Builds the member's card from the items a Query for "SK begins with CARD"
 * returned: the CARD item plus its reward items. null = no card yet (a new
 * member; the first stamp creates it).
 *
 * A reward unlocked BEFORE the card started belongs to an older card: after a
 * free ramen the old reward items stay for 2 minutes so Undo works (data
 * model), and a reset card starts after its old rewards. Such items are
 * ignored. Other "CARD…" sort keys (e.g. the old card's copy for Undo) are
 * ignored too.
 */
export function parseCard(items: readonly RawItem[]): Card | null {
  const cardItem = items.find((item) => item.SK === CARD_SK);
  if (!cardItem) {
    if (
      items.some((item) => typeof item.SK === 'string' && item.SK in REWARD_SKS)
    ) {
      throw new Error('Invalid card: reward items without a CARD item');
    }
    return null;
  }

  const p = new Problems();
  const card: Card = {
    cardNo: p.wholeNumber(cardItem, 'cardNo'),
    stamps: p.count(cardItem, 'stamps'),
    startedOn: p.date(cardItem, 'startedOn'),
  };
  const lastVisitOn = p.optionalDate(cardItem, 'lastVisitOn');
  // Only set the field when there is a value: the domain functions treat a
  // missing lastVisitOn as "never visited", and toStrictEqual in the tests
  // sees the difference between a missing field and one set to undefined.
  if (lastVisitOn !== undefined) card.lastVisitOn = lastVisitOn;

  for (const item of items) {
    // `in` checks that the object has this key; typeof first, because the
    // SK of a broken item might not be text.
    if (typeof item.SK !== 'string' || !(item.SK in REWARD_SKS)) continue;
    const reward = parseReward(item, p);
    if (reward.unlockedOn < card.startedOn) continue; // an older card's reward
    if (REWARD_SKS[item.SK] === 'TOPPING') card.topping = reward;
    else card.ramen = reward;
  }

  p.throwIfAny('card');
  return card;
}

/** A card as the stamp transaction needs it: the card plus its version. */
export interface StoredCard {
  card: Card;
  /**
   * The CARD item's version (optimistic lock, M10): every stamp writes
   * version + 1 and only succeeds if the version is still the one it read.
   * 0 = a CARD item without a version (only possible if written by hand).
   */
  version: number;
}

/**
 * Like parseCard, plus the CARD item's version, for the stamp (M10).
 * null = no card yet: the first stamp creates it.
 */
export function parseStoredCard(items: readonly RawItem[]): StoredCard | null {
  const card = parseCard(items);
  if (!card) return null;
  // parseCard found the CARD item, so find() can't miss here; `!` says so.
  const cardItem = items.find((item) => item.SK === CARD_SK)!;
  if (cardItem.version === undefined) return { card, version: 0 };
  const p = new Problems();
  const version = p.count(cardItem, 'version');
  p.throwIfAny('card');
  return { card, version };
}

function parseReward(item: RawItem, p: Problems): Reward {
  const reward: Reward = {
    status: p.oneOf(item, 'status', ['READY', 'USED'] as const),
    unlockedOn: p.date(item, 'unlockedOn'),
  };
  const usedOn = p.optionalDate(item, 'usedOn');
  if (usedOn !== undefined) reward.usedOn = usedOn;
  return reward;
}

// ----- Staff profiles (M8) -----

/** At most this many branches per staff member (a sanity limit). */
export const MAX_STAFF_BRANCHES = 20;

// A first name: starts with a letter, then letters, spaces, "-", "'" or ".",
// at most 20 characters. \p{L} = any letter in any language (é, ñ, 太…);
// \p{M} = accent marks written as separate characters. The `u` flag turns
// these on. No digits and no "@", so an email address can never be saved here.
const DISPLAY_NAME = /^\p{L}[\p{L}\p{M}' .-]{0,19}$/u;

/** True for a first name the profile accepts, like "Aki" or "Mary-Ann". */
export function isDisplayName(value: string): boolean {
  return DISPLAY_NAME.test(value) && value === value.trim();
}

/** Checks a STAFF / PROFILE item. Throws if it's broken. */
export function parseStaffProfile(item: RawItem): StaffProfile {
  const p = new Problems();
  const displayName = p.text(item, 'displayName');
  if (displayName && !isDisplayName(displayName)) {
    p.list.push('displayName must be a first name (letters, at most 20)');
  }
  const branchIds = staffBranchIds(item.branchIds, p);
  p.throwIfAny('staff profile');
  return { displayName, branchIds };
}

/** branchIds: a list of 1 to 20 different branch codes. */
function staffBranchIds(value: unknown, p: Problems): string[] {
  // Array.isArray narrows `unknown` to `unknown[]`; every() then checks
  // each element's type, so TypeScript knows it's a string[] afterwards.
  if (
    !Array.isArray(value) ||
    !value.every((id): id is string => typeof id === 'string')
  ) {
    p.list.push('branchIds must be a list of branch codes');
    return [];
  }
  if (value.length < 1 || value.length > MAX_STAFF_BRANCHES) {
    p.list.push(`branchIds must have 1 to ${MAX_STAFF_BRANCHES} branches`);
  }
  for (const id of value) {
    try {
      checkBranchId(id);
    } catch {
      p.list.push('branchIds has an invalid branch code');
      break; // one message is enough
    }
  }
  // A Set keeps each value once: fewer elements = there was a duplicate.
  if (new Set(value).size !== value.length) {
    p.list.push('branchIds must not repeat a branch');
  }
  return value;
}

/**
 * The full STAFF / PROFILE item for a staff member, ready to save.
 * It checks the profile with the same parser that reads it back, so the
 * script can never write an item the API would refuse.
 */
export function staffProfileItem(
  userId: string,
  profile: StaffProfile,
  times: { createdAt: Date; updatedAt: Date },
): RawItem {
  const item: RawItem = {
    ...staffKey(checkUserId(userId)),
    type: 'STAFF',
    userId,
    displayName: profile.displayName,
    branchIds: [...profile.branchIds], // a copy: the item doesn't share the caller's list
    createdAt: times.createdAt.toISOString(),
    updatedAt: times.updatedAt.toISOString(),
  };
  parseStaffProfile(item); // throws on a bad name or branch list
  return item;
}

/**
 * A minute of margin on top of the guard's lifetime. Since M10.3 a guard
 * lives as long as the "scan session" (SCAN_SESSION_SECONDS, 15 minutes:
 * Add stamp needs it), and in any case at least until its QR code stops
 * working (single use, M9). With the margin: about 16 minutes after the
 * scan (privacy plan). DynamoDB's TTL deletes it some time after that,
 * usually within a few days.
 */
export const QR_GUARD_MARGIN_SECONDS = 60;

/** One scan of one QR code, as the QR guard item stores it. */
export interface QrScan {
  /** The random id inside the QR code (the guard's key). */
  tokenId: string;
  /** Whose card it was (our random id, never the email). */
  memberId: string;
  /** Who scanned it (the staff member's user id). */
  staffId: string;
  /** The tablet's branch. */
  branchId: string;
  scannedAt: Date;
  /** When the QR code itself stops working (from verifyQrToken). */
  tokenExpiresAt: Date;
}

/**
 * The QR#<tokenId> / QR guard item ("used tickets", data model). POST
 * /staff/scan writes it only if it doesn't exist yet (M9.2), so each QR code
 * works once. Every id is checked first, like the key builders do.
 */
export function qrGuardItem(scan: QrScan): RawItem {
  return {
    ...qrGuardKey(scan.tokenId),
    type: 'QR',
    memberId: checkUserId(scan.memberId),
    scannedBy: checkUserId(scan.staffId),
    branchId: checkBranchId(scan.branchId),
    scannedAt: scan.scannedAt.toISOString(),
    // TTL reads whole Unix seconds. Math.ceil: never a moment early. The
    // later of: the scan session's end (M10.3), the code's own end (M9).
    expiresAt:
      Math.max(
        Math.ceil(scan.scannedAt.getTime() / 1000) + SCAN_SESSION_SECONDS,
        Math.ceil(scan.tokenExpiresAt.getTime() / 1000),
      ) + QR_GUARD_MARGIN_SECONDS,
  };
}

/** A QR guard as the stamp reads it back (M10): who scanned whose code, where, when. */
export interface QrGuard {
  memberId: string;
  scannedBy: string;
  branchId: string;
  scannedAt: Date;
}

/**
 * Checks a QR#<tokenId> / QR item (M10). The stamp takes the member id from
 * here, never from the tablet, so every field is checked like the others.
 */
export function parseQrGuard(item: RawItem): QrGuard {
  const p = new Problems();
  const ids = {
    memberId: p.text(item, 'memberId'),
    scannedBy: p.text(item, 'scannedBy'),
    branchId: p.text(item, 'branchId'),
  };
  for (const [name, value] of Object.entries(ids)) {
    if (value && !isValidId(name, value)) p.list.push(`${name} is not valid`);
  }
  const scannedAtText = p.text(item, 'scannedAt');
  const scannedAt = new Date(scannedAtText);
  // toISOString() round trip: only the exact format qrGuardItem writes.
  if (
    scannedAtText &&
    (Number.isNaN(scannedAt.getTime()) ||
      scannedAt.toISOString() !== scannedAtText)
  ) {
    p.list.push('scannedAt must be a time like 2026-12-14T19:31:50.123Z');
  }
  p.throwIfAny('QR guard');
  return { ...ids, scannedAt };
}

function isValidId(name: string, value: string): boolean {
  try {
    if (name === 'branchId') checkBranchId(value);
    else checkUserId(value);
    return true;
  } catch {
    return false;
  }
}
