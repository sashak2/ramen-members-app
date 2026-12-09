import { describe, expect, it } from 'vitest';
import { cardLabel, ordinal } from '../../src/domain/card-label';

describe('ordinal', () => {
  // Pairs of [number, expected text]; %i and %s in the title are filled in from each pair.
  it.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [10, '10th'],
    [11, '11th'], // 11, 12 and 13 are the tricky ones: not 11st, 12nd, 13rd
    [12, '12th'],
    [13, '13th'],
    [14, '14th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [24, '24th'],
    [101, '101st'],
    [111, '111th'],
    [112, '112th'],
    [113, '113th'],
  ])('%i → %s', (n, want) => {
    expect(ordinal(n)).toBe(want);
  });

  it.each([0, -1, 1.5, Number.NaN])('throws for %s', (n) => {
    expect(() => ordinal(n)).toThrow(RangeError);
  });
});

describe('cardLabel', () => {
  it.each([
    [1, '1st card'],
    [2, '2nd card'],
    [3, '3rd card'],
    [11, '11th card'],
  ])('cardNo %i → %s', (cardNo, want) => {
    expect(cardLabel(cardNo)).toBe(want);
  });
});
