import { describe, expect, it } from 'vitest';
import {
  assertValidRules,
  DEFAULT_RULES,
  type Rules,
} from '../../src/domain/rules';

describe('DEFAULT_RULES', () => {
  it('match the requirements doc', () => {
    expect(DEFAULT_RULES).toEqual({
      toppingAt: 5,
      ramenAt: 10,
      undoSeconds: 120,
      cardInactiveDays: 180,
      resetWarningDays: 30,
    });
  });

  it('are valid', () => {
    expect(() => assertValidRules(DEFAULT_RULES)).not.toThrow();
  });
});

describe('assertValidRules', () => {
  // Each row changes one or two fields of the default rules.
  // Partial<Rules> means "some of the Rules fields, not all of them".
  const badRows: { name: string; change: Partial<Rules>; message: string }[] = [
    {
      name: 'topping at 0 stamps',
      change: { toppingAt: 0 },
      message: 'toppingAt must be a whole number',
    },
    {
      name: 'ramen at 9.5 stamps',
      change: { ramenAt: 9.5 },
      message: 'ramenAt must be a whole number',
    },
    {
      name: 'negative Undo time',
      change: { undoSeconds: -1 },
      message: 'undoSeconds must be a whole number',
    },
    {
      name: 'topping after the ramen',
      change: { toppingAt: 10, ramenAt: 5 },
      message: 'toppingAt must be smaller than ramenAt',
    },
    {
      name: 'topping and ramen at the same count',
      change: { toppingAt: 10 },
      message: 'toppingAt must be smaller than ramenAt',
    },
    {
      name: 'warning longer than the reset time',
      change: { resetWarningDays: 180 },
      message: 'resetWarningDays must be smaller',
    },
  ];

  it.each(badRows)('rejects $name', ({ change, message }) => {
    // { ...a, ...b } copies a, then overwrites it with the fields in b.
    const rules = { ...DEFAULT_RULES, ...change };
    expect(() => assertValidRules(rules)).toThrow(message);
  });
});
