// The staff API: routes under /staff, only for the Cognito "staff" group.
// M8.2: GET /staff/me. Scan (M9), stamp (M10), reward (M11) and Undo (M12)
// come later. Read-only so far: GetItem + Query, like the member API.
import { createApiHandler, type Route } from './lib/handler';
import { apiError, json } from './lib/http';
import { checkStaffBranch } from './lib/staff-access';
import { lazyAppStore, type AppStore } from './lib/store';

/** One branch the tablet may use, as GET /staff/me sends it. */
export interface StaffBranch {
  branchId: string;
  name: string;
  timeZone: string;
}

/** What GET /staff/me answers: never an email, only what the screens show. */
export interface StaffMe {
  /** First name, for "Staff mode · Aki" and the "Aki · Branch 1" chip. */
  displayName: string;
  /** The OPEN branches from the profile, in the profile's order (screen 8b). */
  branches: StaffBranch[];
}

/** The routes, given a way to get the store (tests pass a fake). */
export function staffRoutes(getStore: () => AppStore): Record<string, Route> {
  return {
    // Who is signed in on this tablet, and which branches may it choose?
    // The user id comes only from the checked access token.
    'GET /staff/me': async ({ caller, log }) => {
      const store = getStore();
      const profile = await store.getStaffProfile(caller.userId);
      if (!profile) {
        // In the staff group but no profile: add-staff wasn't finished
        // (it writes the profile first, so this means someone added the
        // group by hand). Different from FORBIDDEN, so the screen can say
        // "ask the manager" instead of "not a staff account".
        log.warn('no staff profile');
        return apiError(403, 'NO_STAFF_PROFILE');
      }

      // Read every branch at the same time (Promise.all), then keep only the
      // ones this person may choose. .map gives one Promise per branch id.
      const found = await Promise.all(
        profile.branchIds.map((branchId) => store.getBranch(branchId)),
      );
      const branches: StaffBranch[] = [];
      profile.branchIds.forEach((branchId, i) => {
        const check = checkStaffBranch(profile, branchId, found[i]);
        if (check.ok) {
          const { name, timeZone } = check.branch;
          branches.push({ branchId, name, timeZone });
        }
      });

      // Counts only: no name, no branch ids (they would show where someone works).
      log.info('staff profile read', {
        branchCount: profile.branchIds.length,
        openBranches: branches.length,
      });
      const answer: StaffMe = { displayName: profile.displayName, branches };
      return json(200, answer);
    },
  };
}

export const handler = createApiHandler({
  fn: 'staff-api',
  requireGroup: 'staff',
  routes: staffRoutes(lazyAppStore()),
});
