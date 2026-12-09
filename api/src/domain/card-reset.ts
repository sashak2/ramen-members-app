// The 180-day inactivity reset: the whole card (stamps and unused rewards)
// resets after 180 days with no visit, and every visit restarts the 180 days.
//
// Nothing is deleted by a timer. The reset is worked out from lastVisitOn
// whenever the card is read:
// - the member API (read-only) shows the reset card and "Your card was reset"
// - the staff API saves the reset and a CARD_RESET log row before the next stamp (M10)
// Because the date is calculated, not stored, a change to cardInactiveDays in
// CONFIG applies to every card at once.

import type { Card, RewardKind } from './card';
import { addDays, daysBetween, type LocalDate } from './local-date';
import type { Rules } from './rules';

/** True if a reset would take something away: stamps or an unused reward. */
export function hasSomethingToLose(card: Card): boolean {
  return card.stamps > 0 || unusedRewards(card).length > 0;
}

/**
 * The day the card resets if the member doesn't visit before it:
 * last visit + cardInactiveDays. A visit on any earlier day keeps the card.
 * undefined = the card never resets (never used, or nothing to lose).
 */
export function cardResetsOn(card: Card, rules: Rules): LocalDate | undefined {
  if (card.lastVisitOn === undefined || !hasSomethingToLose(card)) {
    return undefined;
  }
  return addDays(card.lastVisitOn, rules.cardInactiveDays);
}

/**
 * The reset date to show in the warning banner (screen 2f), or undefined when
 * no warning is needed today. The banner shows from resetWarningDays before
 * the reset day until the day before it.
 */
export function resetWarningDate(
  card: Card,
  today: LocalDate,
  rules: Rules,
): LocalDate | undefined {
  const resetsOn = cardResetsOn(card, rules);
  if (resetsOn === undefined) return undefined;

  const daysLeft = daysBetween(today, resetsOn);
  return daysLeft >= 1 && daysLeft <= rules.resetWarningDays
    ? resetsOn
    : undefined;
}

export type ResetCheck =
  | { reset: false; card: Card }
  | {
      reset: true;
      /** The fresh card: same card number, 0 stamps, no rewards. */
      card: Card;
      /** What the member lost, for the CARD_RESET log row and screen 7. */
      lost: { stamps: number; rewards: RewardKind[] };
    };

/**
 * Checks the card for the inactivity reset. Call it every time a card is
 * loaded, before addStamp / useTopping / useFreeRamen.
 */
export function checkInactivityReset(
  card: Card,
  today: LocalDate,
  rules: Rules,
): ResetCheck {
  const resetsOn = cardResetsOn(card, rules);
  if (resetsOn === undefined || today < resetsOn) {
    return { reset: false, card };
  }
  return {
    reset: true,
    card: {
      // The card number stays: a reset isn't a finished card, so the label
      // stays "1st card" (only a free ramen moves it on to "2nd card").
      cardNo: card.cardNo,
      stamps: 0,
      startedOn: today,
      // No lastVisitOn: the reset isn't a visit, so a stamp today is allowed.
    },
    lost: { stamps: card.stamps, rewards: unusedRewards(card) },
  };
}

/** The rewards that are unlocked but not used yet. */
function unusedRewards(card: Card): RewardKind[] {
  const rewards: RewardKind[] = [];
  if (card.topping?.status === 'READY') rewards.push('TOPPING');
  if (card.ramen?.status === 'READY') rewards.push('RAMEN');
  return rewards;
}
