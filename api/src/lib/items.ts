// Turns raw DynamoDB items into checked TypeScript objects.
// Data in a table isn't checked by TypeScript: someone can type a wrong value
// in the console, or an item can be missing a field. So every field is
// checked here, once, and a broken item throws a clear error instead of
// quietly giving wrong rewards at the counter.

import type { Card, Reward, RewardKind } from '../domain/card';
import { isLocalDate, type LocalDate } from '../domain/local-date';
import { assertValidRules, type Rules } from '../domain/rules';
import { CARD_PREFIX, checkBranchId } from './keys';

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

function parseReward(item: RawItem, p: Problems): Reward {
  const reward: Reward = {
    status: p.oneOf(item, 'status', ['READY', 'USED'] as const),
    unlockedOn: p.date(item, 'unlockedOn'),
  };
  const usedOn = p.optionalDate(item, 'usedOn');
  if (usedOn !== undefined) reward.usedOn = usedOn;
  return reward;
}
