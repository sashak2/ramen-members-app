// A member's stamp card and the "add a stamp" rule.
// These are plain objects with no AWS code: M4 and M10 load them from DynamoDB
// (the CARD and CARD#REWARD#… items), call these functions, and save the result.

import type { LocalDate } from './local-date';
import type { Rules } from './rules';

/** The two rewards. A union of string literals: only these two values are allowed. */
export type RewardKind = 'TOPPING' | 'RAMEN';

/** One unlocked reward (the CARD#REWARD#TOPPING or CARD#REWARD#RAMEN item). */
export interface Reward {
  status: 'READY' | 'USED';
  /** The day of the stamp that unlocked it. It can be used from the NEXT day. */
  unlockedOn: LocalDate;
  /** The day it was used (only when status is 'USED'). The `?` means "optional". */
  usedOn?: LocalDate;
}

/** The member's current card (the CARD item plus its reward items). */
export interface Card {
  /** 1 for the first card, 2 after the first free ramen, and so on. */
  cardNo: number;
  stamps: number;
  startedOn: LocalDate;
  /** The last day with a stamp or a free ramen. Missing on a card never used. */
  lastVisitOn?: LocalDate;
  topping?: Reward;
  ramen?: Reward;
}

/** The card a new member sees before their first stamp (nothing is saved yet). */
export function emptyCard(today: LocalDate): Card {
  return { cardNo: 1, stamps: 0, startedOn: today };
}

/**
 * The result of trying to add a stamp. Either `ok: true` with the new card,
 * or `ok: false` with the reason. TypeScript makes the caller check `ok`
 * before it can read `card` (this is called a "discriminated union").
 */
export type StampResult =
  | { ok: true; card: Card; unlocked?: RewardKind }
  | { ok: false; reason: 'ALREADY_VISITED_TODAY' | 'CARD_FULL' };

/**
 * Adds today's stamp, following the requirements:
 * - one stamp a day at all branches together (a free-ramen visit counts as a visit)
 * - the stamp that reaches `toppingAt` or `ramenAt` unlocks that reward today;
 *   it can be used from the next visit (see rewards.ts)
 * - a full card gets no more stamps: the next visit uses the free ramen instead
 */
export function addStamp(
  card: Card,
  today: LocalDate,
  rules: Rules,
): StampResult {
  if (card.lastVisitOn === today) {
    return { ok: false, reason: 'ALREADY_VISITED_TODAY' };
  }
  if (card.stamps >= rules.ramenAt) {
    return { ok: false, reason: 'CARD_FULL' };
  }

  const stamps = card.stamps + 1;
  // { ...card, … } makes a copy of the card with some fields changed.
  // The original `card` object stays as it was.
  const updated: Card = { ...card, stamps, lastVisitOn: today };

  if (stamps === rules.toppingAt) {
    updated.topping = { status: 'READY', unlockedOn: today };
    return { ok: true, card: updated, unlocked: 'TOPPING' };
  }
  if (stamps === rules.ramenAt) {
    updated.ramen = { status: 'READY', unlockedOn: today };
    return { ok: true, card: updated, unlocked: 'RAMEN' };
  }
  return { ok: true, card: updated };
}
