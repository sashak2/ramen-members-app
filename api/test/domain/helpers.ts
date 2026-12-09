// Small helpers shared by the domain tests (not a test file itself:
// Vitest only runs files ending in .test.ts).

import type { Card } from '../../src/domain/card';
import { addDays, type LocalDate } from '../../src/domain/local-date';

/** Day 1 = 2027-01-01, day 2 = 2027-01-02, … Easier to read in tables than dates. */
export function day(n: number): LocalDate {
  return addDays('2027-01-01', n - 1);
}

/** A card with sensible defaults; pass only the fields a test cares about. */
export function makeCard(fields: Partial<Card> = {}): Card {
  return { cardNo: 1, stamps: 0, startedOn: day(1), ...fields };
}
