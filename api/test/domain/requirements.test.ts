// The examples from the requirements doc, played as stories: a list of visits,
// each with what staff do and what the app should answer.

import { describe, expect, it } from 'vitest';
import { addStamp, emptyCard, type Card } from '../../src/domain/card';
import { checkInactivityReset } from '../../src/domain/card-reset';
import type { LocalDate } from '../../src/domain/local-date';
import { useFreeRamen, useTopping } from '../../src/domain/rewards';
import { DEFAULT_RULES } from '../../src/domain/rules';
import { day } from './helpers';

type Action = 'stamp' | 'topping' | 'ramen';
type Step = [dayNo: number, action: Action, expected: string];

/**
 * Plays the steps in order on one card and returns what happened at each step.
 * Like the API will (M10), it checks the 180-day reset before every action.
 */
function play(steps: Step[]): string[] {
  let card: Card = emptyCard(day(1));
  return steps.map(([dayNo, action]) => {
    const today = day(dayNo);
    const resetCheck = checkInactivityReset(card, today, DEFAULT_RULES);
    const result = act(resetCheck.card, today, action);
    card = result.card;
    return resetCheck.reset ? `reset, ${result.text}` : result.text;
  });
}

/** One staff action on the card: the new card and a short text of what happened. */
function act(
  card: Card,
  today: LocalDate,
  action: Action,
): { card: Card; text: string } {
  if (action === 'stamp') {
    const r = addStamp(card, today, DEFAULT_RULES);
    if (!r.ok) return { card, text: r.reason };
    const text = r.unlocked
      ? `${r.card.stamps} + ${r.unlocked} unlocked`
      : `${r.card.stamps}`;
    return { card: r.card, text };
  }
  if (action === 'topping') {
    const r = useTopping(card, today);
    if (!r.ok) return { card, text: r.reason };
    return { card: r.card, text: 'TOPPING used' };
  }
  const r = useFreeRamen(card, today);
  if (!r.ok) return { card, text: r.reason };
  const text = `${r.used.join(' + ')} used, card ${r.card.cardNo} starts`;
  return { card: r.card, text };
}

// Comparing the whole list at once: if one step is wrong, the test output
// shows exactly which one, with every other step for context.
function check(steps: Step[]) {
  expect(play(steps)).toEqual(steps.map(([, , expected]) => expected));
}

describe('requirements examples', () => {
  it('10 paid visits, the 11th bowl is free, then a new card', () => {
    check([
      [1, 'stamp', '1'],
      [1, 'stamp', 'ALREADY_VISITED_TODAY'], // one stamp a day, even at another branch
      [3, 'stamp', '2'],
      [8, 'stamp', '3'],
      [9, 'stamp', '4'],
      [15, 'stamp', '5 + TOPPING unlocked'],
      [15, 'topping', 'NEXT_VISIT'], // ready from the next visit, not this one
      [20, 'stamp', '6'], // the topping didn't use up stamps
      [20, 'topping', 'TOPPING used'],
      [20, 'topping', 'USED'],
      [21, 'stamp', '7'],
      [22, 'stamp', '8'],
      [23, 'stamp', '9'],
      [24, 'stamp', '10 + RAMEN unlocked'],
      [24, 'ramen', 'NEXT_VISIT'],
      [30, 'stamp', 'CARD_FULL'], // the 11th visit is the free bowl, not a stamp
      [30, 'ramen', 'RAMEN used, card 2 starts'],
      [30, 'stamp', 'ALREADY_VISITED_TODAY'], // a free-ramen visit gets no stamp
      [31, 'stamp', '1'],
    ]);
  });

  it('an unused topping goes on the free ramen, then it ends', () => {
    check([
      [1, 'stamp', '1'],
      [2, 'stamp', '2'],
      [3, 'stamp', '3'],
      [4, 'stamp', '4'],
      [5, 'stamp', '5 + TOPPING unlocked'],
      [6, 'stamp', '6'],
      [7, 'stamp', '7'],
      [8, 'stamp', '8'],
      [9, 'stamp', '9'],
      [10, 'stamp', '10 + RAMEN unlocked'],
      [11, 'ramen', 'RAMEN + TOPPING used, card 2 starts'],
      [12, 'topping', 'NOT_UNLOCKED'], // no carry-over to the new card
    ]);
  });

  it('the card resets after 180 days with no visit; every visit restarts the 180 days', () => {
    check([
      [1, 'stamp', '1'],
      [2, 'stamp', '2'],
      [3, 'stamp', '3'],
      [4, 'stamp', '4'],
      [5, 'stamp', '5 + TOPPING unlocked'], // last visit day 5 → resets on day 185
      [184, 'stamp', '6'], // the last day to visit: the card is kept → now resets on day 364
      [364, 'stamp', 'reset, 1'], // 180 days with no visit: 6 stamps lost, today's stamp counts
      [364, 'topping', 'NOT_UNLOCKED'], // the unused topping was lost too
    ]);
  });
});
