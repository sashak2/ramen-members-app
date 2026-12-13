// What the staff screen shows after a scan (design screen 5, M9): the
// member's stamps and rewards, worked out with the same rules as the
// member's own card (card-view.ts), so both screens always agree.
// Never the email: the staff API doesn't know it (it lives only in Cognito).

import { checkInactivityReset } from './card-reset';
import type { Card } from './card';
import { cardView } from './card-view';
import type { LocalDate } from './local-date';
import type { RewardState } from './rewards';
import type { Rules } from './rules';

/** The card as the staff screen shows it. `null` = nothing to show. */
export interface StaffCardView {
  /** The BRANCH's date today (the tablet's branch time zone). */
  today: LocalDate;
  /** '1st card', '2nd card'… */
  label: string;
  stamps: number;
  /** From CONFIG (5 and 10 today): the "4 / 10" and the bar. */
  toppingAt: number;
  ramenAt: number;
  /** NOT_UNLOCKED, NEXT_VISIT ("Ready from next visit"), READY or USED. */
  topping: RewardState;
  ramen: RewardState;
  /** An unused topping ends with this card: "add it to the free ramen". */
  toppingEndsWithCard: boolean;
  /**
   * The member already had a visit today (a stamp or the free ramen), so
   * M10 will refuse a 2nd stamp: the screen shows "Already stamped today".
   */
  visitedToday: boolean;
  /** Today's visit was the free ramen, and this new card started (no stamp). */
  freeRamenToday: boolean;
  /** "Last visit: Nov 28" (the branch's date), or null for no visit yet. */
  lastVisitOn: LocalDate | null;
  /** The card was reset after 180 days with no visit (stamps start at 0). */
  wasReset: boolean;
}

/**
 * Builds the staff view. `card` is null when the member has no CARD item yet
 * (a new member: the first stamp creates it in M10).
 */
export function staffCardView(
  card: Card | null,
  today: LocalDate,
  rules: Rules,
): StaffCardView {
  // The member's view already has most answers: reuse it, don't repeat it.
  const view = cardView(card, today, rules);
  // The last visit of the card as SHOWN: after a 180-day reset there is none.
  const shown = card ? checkInactivityReset(card, today, rules).card : null;
  const lastVisitOn = shown?.lastVisitOn ?? null;

  return {
    today,
    label: view.label,
    stamps: view.stamps,
    toppingAt: view.toppingAt,
    ramenAt: view.ramenAt,
    topping: view.topping,
    ramen: view.ramen,
    toppingEndsWithCard: view.toppingEndsWithCard,
    visitedToday: lastVisitOn === today,
    freeRamenToday: view.newCardToday,
    lastVisitOn,
    wasReset: view.wasReset !== null,
  };
}
