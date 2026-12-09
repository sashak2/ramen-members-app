// The reward rules as data (not code), so the shop can change them later.
// In DynamoDB they live in the CONFIG / RULES item; the API reads that item
// (M4) and passes a Rules object to the domain functions.

/** The numbers the business rules depend on. */
export interface Rules {
  /** Stamps that unlock the free topping. */
  toppingAt: number;
  /** Stamps that unlock the free bowl of ramen (and finish the card). */
  ramenAt: number;
  /** How long staff can Undo a stamp or a reward, in seconds. */
  undoSeconds: number;
  /** Days with no visit before the whole card resets. */
  cardInactiveDays: number;
  /** How many days before the reset the card shows the warning. */
  resetWarningDays: number;
}

/** The values from the requirements doc. Seeded into CONFIG in M4, used by tests. */
export const DEFAULT_RULES: Rules = {
  toppingAt: 5,
  ramenAt: 10,
  undoSeconds: 120,
  cardInactiveDays: 180,
  resetWarningDays: 30,
};

/**
 * Throws an Error if the rules can't work (e.g. a typo in the CONFIG item).
 * Better to fail loudly at the counter than to give wrong rewards quietly.
 */
export function assertValidRules(rules: Rules): void {
  const problems: string[] = [];

  // Object.entries gives [name, value] pairs, so one loop checks every field.
  for (const [name, value] of Object.entries(rules)) {
    if (!Number.isInteger(value) || value < 1) {
      problems.push(`${name} must be a whole number of 1 or more`);
    }
  }
  if (rules.toppingAt >= rules.ramenAt) {
    problems.push('toppingAt must be smaller than ramenAt');
  }
  if (rules.resetWarningDays >= rules.cardInactiveDays) {
    problems.push('resetWarningDays must be smaller than cardInactiveDays');
  }

  if (problems.length > 0) {
    throw new Error(`Invalid rules: ${problems.join('; ')}`);
  }
}
