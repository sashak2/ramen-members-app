// Undo: staff can undo a stamp or a reward for 2 minutes (undoSeconds), from
// the same spot they tapped. Undo is off for the first second, so a double tap
// can't add a stamp and undo it at once. Undo puts the card back exactly as it
// was before the action. (The UNDO log row and the "not undone twice" check
// on the eventId are the API's job, in M12.)

import type { Card, RewardKind } from './card';
import type { LocalDate } from './local-date';
import type { Rules } from './rules';

/** Undo is off for this long after the action (stops double taps). */
export const UNDO_DELAY_MS = 1000;

/** Where an action is in its Undo window. */
export type UndoWindow = 'TOO_SOON' | 'OPEN' | 'CLOSED';

/** `eventAt` and `now` are exact moments (Date), not calendar days. */
export function undoWindow(eventAt: Date, now: Date, rules: Rules): UndoWindow {
  // getTime() gives milliseconds since 1970, so subtracting gives the time between.
  const elapsed = now.getTime() - eventAt.getTime();
  // A negative `elapsed` (now before eventAt, e.g. two servers' clocks a tiny
  // bit apart) also counts as too soon.
  if (elapsed < UNDO_DELAY_MS) return 'TOO_SOON';
  return elapsed < rules.undoSeconds * 1000 ? 'OPEN' : 'CLOSED';
}

/** The moment the Undo button disappears (for the countdown on the staff screen). */
export function undoClosesAt(eventAt: Date, rules: Rules): Date {
  return new Date(eventAt.getTime() + rules.undoSeconds * 1000);
}

/** What the API remembers about an action, so it can be undone. */
export type UndoableEvent =
  | {
      kind: 'STAMP';
      at: Date;
      cardNo: number;
      stampsBefore: number;
      /** The card's lastVisitOn before this stamp (missing if it had none). */
      lastVisitBefore?: LocalDate;
      /** The reward this stamp unlocked, if any. */
      unlocked?: RewardKind;
    }
  | { kind: 'TOPPING'; at: Date; cardNo: number }
  | {
      kind: 'FREE_RAMEN';
      at: Date;
      /** The finished card, kept for the Undo window (it has the cardNo). */
      cardBefore: Card;
    };

export type UndoResult =
  | { ok: true; card: Card }
  | {
      ok: false;
      /**
       * TOO_SOON:     within the first second
       * UNDO_CLOSED:  after 2 minutes (screen 8c "Undo closed")
       * CARD_CHANGED: the card isn't as this action left it (e.g. a new card
       *               started), so undoing it would break something
       */
      reason: 'TOO_SOON' | 'UNDO_CLOSED' | 'CARD_CHANGED';
    };

/** Undoes one action on the current card, if the window and the card allow it. */
export function undo(
  card: Card,
  event: UndoableEvent,
  now: Date,
  rules: Rules,
): UndoResult {
  const window = undoWindow(event.at, now, rules);
  if (window === 'TOO_SOON') return { ok: false, reason: 'TOO_SOON' };
  if (window === 'CLOSED') return { ok: false, reason: 'UNDO_CLOSED' };

  // `switch` on `kind`: inside each `case`, TypeScript knows which kind of
  // event it is, so it allows event.stampsBefore only in the STAMP case.
  switch (event.kind) {
    case 'STAMP':
      return undoStamp(card, event);
    case 'TOPPING':
      return undoTopping(card, event);
    case 'FREE_RAMEN':
      return undoFreeRamen(card, event);
  }
}

// Extract<A, B> picks the member of union A that matches B: here, the STAMP event.
type StampEvent = Extract<UndoableEvent, { kind: 'STAMP' }>;
type ToppingEvent = Extract<UndoableEvent, { kind: 'TOPPING' }>;
type FreeRamenEvent = Extract<UndoableEvent, { kind: 'FREE_RAMEN' }>;

const CARD_CHANGED = { ok: false, reason: 'CARD_CHANGED' } as const;

function undoStamp(card: Card, event: StampEvent): UndoResult {
  // The card must be the same card, with exactly this one stamp added since.
  // After a free ramen the card number is different: a stamp on the old card
  // can't be undone any more (requirements: "Undo" rule).
  if (card.cardNo !== event.cardNo || card.stamps !== event.stampsBefore + 1) {
    return CARD_CHANGED;
  }

  const restored: Card = {
    ...card,
    stamps: event.stampsBefore,
    lastVisitOn: event.lastVisitBefore,
  };
  // A key set to undefined is still "there": DynamoDB's marshalling rejects
  // undefined values, so remove the key with `delete` (on our copy, not on `card`).
  if (restored.lastVisitOn === undefined) delete restored.lastVisitOn;

  if (event.unlocked === 'TOPPING') {
    // The unlocked reward can't have been used yet (ready from the next visit only).
    if (card.topping?.status !== 'READY') return CARD_CHANGED;
    delete restored.topping;
  }
  if (event.unlocked === 'RAMEN') {
    if (card.ramen?.status !== 'READY') return CARD_CHANGED;
    delete restored.ramen;
  }
  return { ok: true, card: restored };
}

function undoTopping(card: Card, event: ToppingEvent): UndoResult {
  if (card.cardNo !== event.cardNo || card.topping?.status !== 'USED') {
    return CARD_CHANGED;
  }
  // Back to "ready": same unlock day, no usedOn.
  const topping = {
    status: 'READY' as const,
    unlockedOn: card.topping.unlockedOn,
  };
  return { ok: true, card: { ...card, topping } };
}

function undoFreeRamen(card: Card, event: FreeRamenEvent): UndoResult {
  // The new card must still be exactly as the free ramen started it.
  const untouchedNewCard =
    card.cardNo === event.cardBefore.cardNo + 1 && card.stamps === 0;
  if (!untouchedNewCard) return CARD_CHANGED;

  // The old card comes back as it was: 10 stamps, the free ramen ready,
  // and the topping as it was (ready again if it went on the ramen).
  return { ok: true, card: event.cardBefore };
}
