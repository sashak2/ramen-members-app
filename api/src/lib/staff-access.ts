// May this staff member work at this branch? (M8.2)
// Used by GET /staff/me to list the branches a tablet may choose (screen 8b),
// and from M9 by the scan, on the SERVER, for the branch the tablet sends:
// the tablet's own check is only a convenience, a changed tablet can send
// any branch id.
import type { Branch, StaffProfile } from './items';

/** Why a branch was refused. Each one gets its own message on screen 8c. */
export type BranchRefusal =
  | 'NOT_YOUR_BRANCH' // not in the staff member's branchIds
  | 'UNKNOWN_BRANCH' // in branchIds, but no such BRANCH item
  | 'BRANCH_CLOSED'; // the branch exists but is closed (active: false)

/**
 * The answer is a discriminated union: `ok` tells which shape it is, so
 * after `if (check.ok)` TypeScript knows `check.branch` exists, and in the
 * else part it knows `check.reason` exists.
 */
export type BranchCheck =
  { ok: true; branch: Branch } | { ok: false; reason: BranchRefusal };

/**
 * Checks one branch for one staff member. `branch` is what the store found
 * for `branchId` (null = no such branch).
 * The profile is checked FIRST: someone who doesn't work at a branch learns
 * nothing about it (not even whether it exists or is closed).
 */
export function checkStaffBranch(
  profile: StaffProfile,
  branchId: string,
  branch: Branch | null,
): BranchCheck {
  if (!profile.branchIds.includes(branchId)) {
    return { ok: false, reason: 'NOT_YOUR_BRANCH' };
  }
  // The item's own id must match too: a wrong item can never pass as this branch.
  if (!branch || branch.branchId !== branchId) {
    return { ok: false, reason: 'UNKNOWN_BRANCH' };
  }
  if (!branch.active) return { ok: false, reason: 'BRANCH_CLOSED' };
  return { ok: true, branch };
}
