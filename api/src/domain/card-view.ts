// What the member's card screens (2a–2f) need to know, worked out from the
// card with the business rules. GET /me/card (M6) sends this as JSON, and the
// web app only turns it into words and pictures: the rules live in ONE place.

import { cardLabel } from './card-label';
import { emptyCard, type Card, type RewardKind } from './card';
import { checkInactivityReset, resetWarningDate } from './card-reset';
import type { LocalDate } from './local-date';
import {
  rewardState,
  toppingEndsWithThisCard,
  type RewardState,
} from './rewards';
import type { Rules } from './rules';

/**
 * The card as the member's screens show it. Fields that can be "nothing" use
 * `null`, not a missing field: JSON has no `undefined`, so `null` makes the
 * answer's shape the same every time.
 */
export interface CardView {
  /** The shop's date today (America/Vancouver), e.g. '2026-12-11'. */
  today: LocalDate;
  cardNo: number;
  /** '1st card', '2nd card'… (shown as "Stamps · 1st card"). */
  label: string;
  stamps: number;
  /** From CONFIG, so the screens follow the shop's rules (5 and 10 today). */
  toppingAt: number;
  ramenAt: number;
  /** From CONFIG too: "No visit for 180 days?" and the warning "a month before". */
  cardInactiveDays: number;
  resetWarningDays: number;
  /** NOT_UNLOCKED, NEXT_VISIT (unlocked today), READY or USED. */
  topping: RewardState;
  ramen: RewardState;
  /** An unused topping ends with this card (warning at 9, tag at 10). */
  toppingEndsWithCard: boolean;
  /** The free ramen was used today and this new card started (screen 2e). */
  newCardToday: boolean;
  /** The reset date for the amber banner (screen 2f), or null: no banner. */
  resetsOn: LocalDate | null;
  /** The card was reset for no visit in 180 days (screen 7), or null. */
  wasReset: { stamps: number; rewards: RewardKind[] } | null;
}

/**
 * Builds the view. `card` is null for a member with no CARD item yet: the
 * member API is read-only, so a new member sees an empty card and the first
 * stamp (staff API, M10) creates it.
 */
export function cardView(
  card: Card | null,
  today: LocalDate,
  rules: Rules,
): CardView {
  // ?? = "if the left side is null or undefined, use the right side".
  const loaded = card ?? emptyCard(today);

  // A card past its reset date is shown as reset. Nothing is saved here:
  // the staff API saves the reset (and its log row) at the next stamp.
  const check = checkInactivityReset(loaded, today, rules);
  const shown = check.card;

  return {
    today,
    cardNo: shown.cardNo,
    label: cardLabel(shown.cardNo),
    stamps: shown.stamps,
    toppingAt: rules.toppingAt,
    ramenAt: rules.ramenAt,
    cardInactiveDays: rules.cardInactiveDays,
    resetWarningDays: rules.resetWarningDays,
    topping: rewardState(shown.topping, today),
    ramen: rewardState(shown.ramen, today),
    toppingEndsWithCard: toppingEndsWithThisCard(shown, today, rules),
    newCardToday: isNewCardToday(shown, today),
    resetsOn: resetWarningDate(shown, today, rules) ?? null,
    wasReset: check.reset ? check.lost : null,
  };
}

/**
 * True on the day of a free ramen: useFreeRamen (M3) starts the next card
 * with 0 stamps, startedOn = today and lastVisitOn = today. A reset card has
 * no lastVisitOn, and the 1st card can't follow a free ramen, so neither counts.
 */
function isNewCardToday(card: Card, today: LocalDate): boolean {
  return (
    card.cardNo > 1 &&
    card.stamps === 0 &&
    card.startedOn === today &&
    card.lastVisitOn === today
  );
}
