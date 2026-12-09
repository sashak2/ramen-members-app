// The card's label on the card screens: "1st card", "2nd card", "3rd card"…
// (decided in M2: no card number is shown, only the ordinal from cardNo).

// Intl.PluralRules knows English ordinal rules: 1 → 'one' (st), 2 → 'two' (nd),
// 3 → 'few' (rd), everything else → 'other' (th), including 11, 12 and 13.
const ordinalRules = new Intl.PluralRules('en-US', { type: 'ordinal' });

// Record<A, B> is an object type: every key of type A has a value of type B.
// Listing all six categories means TypeScript would complain if one were missing.
const SUFFIXES: Record<Intl.LDMLPluralRule, string> = {
  one: 'st',
  two: 'nd',
  few: 'rd',
  zero: 'th',
  many: 'th',
  other: 'th',
};

/** 1 → '1st', 2 → '2nd', 11 → '11th', 22 → '22nd'. Whole numbers of 1 or more. */
export function ordinal(n: number): string {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`Expected a whole number of 1 or more, got ${n}`);
  }
  return `${n}${SUFFIXES[ordinalRules.select(n)]}`;
}

/** The label for a card number: 1 → '1st card'. */
export function cardLabel(cardNo: number): string {
  return `${ordinal(cardNo)} card`;
}
