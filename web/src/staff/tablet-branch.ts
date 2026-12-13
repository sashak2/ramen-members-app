// This tablet's branch (M8.3, screen 8b): chosen once per device and kept in
// the browser's localStorage, so the next staff member who signs in on the
// same tablet doesn't have to choose again.
//
// Privacy: only the branch's code and its (made-up) name are kept, never
// who chose it. The value belongs to the TABLET, so signing out keeps it.

/** The localStorage key. "ramen." = our app's prefix (like ramen.resetNoticeSeen). */
export const TABLET_BRANCH_KEY = 'ramen.staffBranch';

/** What is kept: the code (sent to the API from M9) and the name (shown). */
export interface TabletBranch {
  branchId: string;
  name: string;
}

// Same rule as the API's branch codes (api/src/lib/keys.ts).
const BRANCH_ID = /^[a-z0-9-]{1,20}$/;

/**
 * Where the value lives. A parameter with a default: tests pass their own.
 * `Pick<Storage, ...>` = only the two methods we use.
 */
type BranchStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The browser's localStorage, or null where it's blocked (some private modes). */
function browserStorage(): BranchStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The saved branch, or null (none saved, storage blocked, or broken value). */
export function readTabletBranch(
  storage: BranchStorage | null = browserStorage(),
): TabletBranch | null {
  try {
    const text = storage?.getItem(TABLET_BRANCH_KEY);
    if (!text) return null;
    const value: unknown = JSON.parse(text);
    const { branchId, name } = (value ?? {}) as Record<string, unknown>;
    if (
      typeof branchId === 'string' &&
      BRANCH_ID.test(branchId) &&
      typeof name === 'string' &&
      name !== '' &&
      name.length <= 60
    ) {
      return { branchId, name };
    }
    return null; // someone edited it by hand: ask again
  } catch {
    return null; // not JSON, or storage blocked
  }
}

/**
 * Saves the branch. Returns false if the browser refused (storage blocked or
 * full): the app still uses the branch, but will ask again next time.
 */
export function saveTabletBranch(
  branch: TabletBranch,
  storage: BranchStorage | null = browserStorage(),
): boolean {
  try {
    if (!storage) return false;
    // A new object with only these two fields: nothing else gets saved.
    const value: TabletBranch = {
      branchId: branch.branchId,
      name: branch.name,
    };
    storage.setItem(TABLET_BRANCH_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
