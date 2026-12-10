// Turns raw DynamoDB items into checked TypeScript objects.
// Data in a table isn't checked by TypeScript: someone can type a wrong value
// in the console, or an item can be missing a field. So every field is
// checked here, once, and a broken item throws a clear error instead of
// quietly giving wrong rewards at the counter.

import { assertValidRules, type Rules } from '../domain/rules';
import { checkBranchId } from './keys';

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
