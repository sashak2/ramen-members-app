import { describe, expect, it } from 'vitest';
import type { Branch, StaffProfile } from '../../src/lib/items';
import { checkStaffBranch, type BranchCheck } from '../../src/lib/staff-access';

const AKI: StaffProfile = { displayName: 'Aki', branchIds: ['br1', 'br2'] };

const branch = (branchId: string, active = true): Branch => ({
  branchId,
  name: `Branch ${branchId.slice(2)}`,
  timeZone: 'America/Vancouver',
  active,
});

describe('checkStaffBranch', () => {
  it.each<[string, string, Branch | null, BranchCheck]>([
    [
      'own, open branch',
      'br1',
      branch('br1'),
      { ok: true, branch: branch('br1') },
    ],
    [
      '2nd own branch',
      'br2',
      branch('br2'),
      { ok: true, branch: branch('br2') },
    ],
    [
      'own branch, closed',
      'br2',
      branch('br2', false),
      { ok: false, reason: 'BRANCH_CLOSED' },
    ],
    [
      'own branch, no such item',
      'br2',
      null,
      { ok: false, reason: 'UNKNOWN_BRANCH' },
    ],
    [
      'own id, but the item is another branch',
      'br2',
      branch('br1'),
      { ok: false, reason: 'UNKNOWN_BRANCH' },
    ],
    [
      'not in the profile, open',
      'br3',
      branch('br3'),
      { ok: false, reason: 'NOT_YOUR_BRANCH' },
    ],
    // Profile first: nothing is said about a branch you don't work at.
    [
      'not in the profile, closed',
      'br3',
      branch('br3', false),
      { ok: false, reason: 'NOT_YOUR_BRANCH' },
    ],
    [
      'not in the profile, missing',
      'br9',
      null,
      { ok: false, reason: 'NOT_YOUR_BRANCH' },
    ],
    ['empty id', '', null, { ok: false, reason: 'NOT_YOUR_BRANCH' }],
    [
      'different case',
      'BR1',
      branch('br1'),
      { ok: false, reason: 'NOT_YOUR_BRANCH' },
    ],
  ])('%s', (_, branchId, found, expected) => {
    expect(checkStaffBranch(AKI, branchId, found)).toStrictEqual(expected);
  });
});
