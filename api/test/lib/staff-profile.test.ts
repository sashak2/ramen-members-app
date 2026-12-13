// The STAFF#<userId> / PROFILE item (M8.1): first name + branch list.
import { describe, expect, it } from 'vitest';
import {
  isDisplayName,
  parseStaffProfile,
  staffProfileItem,
  type RawItem,
} from '../../src/lib/items';

const USER = '01JF0000000000000000000001';
const CREATED = new Date('2026-12-14T18:00:00Z');
const UPDATED = new Date('2026-12-15T19:30:00Z');

const ITEM: RawItem = {
  PK: `STAFF#${USER}`,
  SK: 'PROFILE',
  type: 'STAFF',
  userId: USER,
  displayName: 'Aki',
  branchIds: ['br1', 'br2'],
  createdAt: '2026-12-14T18:00:00.000Z',
  updatedAt: '2026-12-15T19:30:00.000Z',
};

describe('isDisplayName', () => {
  it.each<[string, boolean]>([
    ['Aki', true],
    ['A', true], // one letter is a name
    ['Mary-Ann', true],
    ["O'Neil", true],
    ['Mary Ann', true],
    ['Zoë', true], // accented letter
    ['太郎', true], // any language
    ['A'.repeat(20), true], // longest allowed
    ['A'.repeat(21), false], // one too long
    ['', false],
    [' Aki', false], // starts with a space
    ['Aki ', false], // ends with a space
    ['-Aki', false], // must start with a letter
    ['Aki2', false], // no digits
    ['aki@example.com', false], // never an email
    ['Aki\nBo', false], // no line breaks
  ])('%j → %s', (name, ok) => {
    expect(isDisplayName(name)).toBe(ok);
  });
});

describe('parseStaffProfile', () => {
  it('returns only the profile fields', () => {
    expect(parseStaffProfile(ITEM)).toStrictEqual({
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
  });

  it.each<[string, RawItem, string]>([
    [
      'no name',
      { ...ITEM, displayName: undefined },
      'displayName must be text',
    ],
    [
      'an email as the name',
      { ...ITEM, displayName: 'aki@example.com' },
      'displayName must be a first name',
    ],
    [
      'branchIds missing',
      { ...ITEM, branchIds: undefined },
      'branchIds must be a list of branch codes',
    ],
    [
      'branchIds is text',
      { ...ITEM, branchIds: 'br1' },
      'branchIds must be a list of branch codes',
    ],
    [
      'a number in the list',
      { ...ITEM, branchIds: ['br1', 2] },
      'branchIds must be a list of branch codes',
    ],
    [
      'an empty list',
      { ...ITEM, branchIds: [] },
      'branchIds must have 1 to 20 branches',
    ],
    [
      '21 branches',
      { ...ITEM, branchIds: Array.from({ length: 21 }, (_, i) => `br${i}`) },
      'branchIds must have 1 to 20 branches',
    ],
    [
      'a bad branch code',
      { ...ITEM, branchIds: ['br1', 'BR#2'] },
      'branchIds has an invalid branch code',
    ],
    [
      'a repeated branch',
      { ...ITEM, branchIds: ['br1', 'br1'] },
      'branchIds must not repeat a branch',
    ],
  ])('refuses %s', (_, item, message) => {
    expect(() => parseStaffProfile(item)).toThrow(message);
  });

  it('accepts exactly 20 branches', () => {
    const branchIds = Array.from({ length: 20 }, (_, i) => `br${i}`);
    expect(parseStaffProfile({ ...ITEM, branchIds }).branchIds).toHaveLength(
      20,
    );
  });

  it('lists every problem in one error', () => {
    expect(() =>
      parseStaffProfile({ ...ITEM, displayName: 'x1', branchIds: [] }),
    ).toThrow(
      'Invalid staff profile: displayName must be a first name (letters, at most 20); ' +
        'branchIds must have 1 to 20 branches',
    );
  });
});

describe('staffProfileItem', () => {
  it('builds the full item with keys, type and times', () => {
    expect(
      staffProfileItem(
        USER,
        { displayName: 'Aki', branchIds: ['br1', 'br2'] },
        { createdAt: CREATED, updatedAt: UPDATED },
      ),
    ).toStrictEqual(ITEM);
  });

  it('copies the branch list (later changes to it do not leak in)', () => {
    const branchIds = ['br1'];
    const item = staffProfileItem(
      USER,
      { displayName: 'Aki', branchIds },
      { createdAt: CREATED, updatedAt: UPDATED },
    );
    branchIds.push('br2');
    expect(item.branchIds).toStrictEqual(['br1']);
  });

  it('reads back to the same profile', () => {
    const profile = { displayName: 'Mary-Ann', branchIds: ['br2'] };
    const item = staffProfileItem(USER, profile, {
      createdAt: CREATED,
      updatedAt: UPDATED,
    });
    expect(parseStaffProfile(item)).toStrictEqual(profile);
  });

  it.each<[string, string, string, string[], string]>([
    ['a bad user id', 'X#CARD', 'Aki', ['br1'], 'Invalid userId'],
    [
      'a bad name',
      USER,
      'aki@example.com',
      ['br1'],
      'displayName must be a first name',
    ],
    ['no branches', USER, 'Aki', [], 'branchIds must have 1 to 20 branches'],
  ])('refuses %s', (_, userId, displayName, branchIds, message) => {
    expect(() =>
      staffProfileItem(
        userId,
        { displayName, branchIds },
        { createdAt: CREATED, updatedAt: UPDATED },
      ),
    ).toThrow(message);
  });
});
