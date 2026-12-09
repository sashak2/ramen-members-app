// Using the rewards: the free topping and the free bowl of ramen.

import type { Card, Reward, RewardKind } from './card';
import type { LocalDate } from './local-date';
import type { Rules } from './rules';

/**
 * What a reward looks like today:
 * - NOT_UNLOCKED: not enough stamps yet
 * - NEXT_VISIT:   unlocked today; staff see "Ready from next visit", no Use button
 * - READY:        can be used now
 * - USED:         already used on this card
 */
export type RewardState = 'NOT_UNLOCKED' | 'NEXT_VISIT' | 'READY' | 'USED';

export function rewardState(
  reward: Reward | undefined,
  today: LocalDate,
): RewardState {
  if (reward === undefined) return 'NOT_UNLOCKED';
  if (reward.status === 'USED') return 'USED';
  // LocalDate strings compare correctly as text: '2026-12-08' < '2026-12-09'.
  return reward.unlockedOn < today ? 'READY' : 'NEXT_VISIT';
}

/** Why a reward can't be used: every state except READY. */
export type CannotUseReason = Exclude<RewardState, 'READY'>;

export type UseToppingResult =
  { ok: true; card: Card } | { ok: false; reason: CannotUseReason };

/**
 * Uses the free topping. The stamps stay the same: the topping doesn't use
 * up stamps, so the card keeps counting towards the free ramen.
 */
export function useTopping(card: Card, today: LocalDate): UseToppingResult {
  // After this `if`, TypeScript knows card.topping is a Reward, not undefined
  // (this is called "narrowing").
  if (card.topping === undefined) return { ok: false, reason: 'NOT_UNLOCKED' };

  const state = rewardState(card.topping, today);
  if (state !== 'READY') return { ok: false, reason: state };
  return { ok: true, card: { ...card, topping: used(card.topping, today) } };
}

export type UseFreeRamenResult =
  | {
      ok: true;
      /** The new, empty card that starts today. */
      card: Card;
      /** The rewards used on this visit: one audit log row each. */
      used: RewardKind[];
    }
  | { ok: false; reason: CannotUseReason };

/**
 * Uses the free ramen, which finishes the card:
 * - an unused free topping goes on the ramen too, then it's gone (no carry-over)
 * - this visit gets no stamp, and a new card starts at 0 today
 */
export function useFreeRamen(card: Card, today: LocalDate): UseFreeRamenResult {
  const state = rewardState(card.ramen, today);
  if (state !== 'READY') return { ok: false, reason: state };

  const used: RewardKind[] = ['RAMEN'];
  if (rewardState(card.topping, today) === 'READY') {
    used.push('TOPPING');
  }

  const newCard: Card = {
    cardNo: card.cardNo + 1,
    stamps: 0,
    startedOn: today,
    // Counts as today's visit, so a stamp later today is blocked.
    lastVisitOn: today,
  };
  return { ok: true, card: newCard, used };
}

/**
 * True when an unused free topping will end with this card, from one stamp
 * before the free ramen (9 of 10). The card screens use it for the warning
 * at 9 stamps and the "+ Free topping" tag on the free-ramen banner at 10.
 */
export function toppingEndsWithThisCard(
  card: Card,
  today: LocalDate,
  rules: Rules,
): boolean {
  const toppingUnused = ['READY', 'NEXT_VISIT'].includes(
    rewardState(card.topping, today),
  );
  return toppingUnused && card.stamps >= rules.ramenAt - 1;
}

function used(reward: Reward, today: LocalDate): Reward {
  return { ...reward, status: 'USED', usedOn: today };
}
