// The staff API: routes under /staff, only for the Cognito "staff" group.
// M8.2: GET /staff/me. M9.2: POST /staff/scan. Stamp (M10), reward (M11)
// and Undo (M12) come later. Its only write so far is the QR guard
// (IAM allows PutItem on QR#… keys only).
import { localDate } from './domain/local-date';
import { staffCardView } from './domain/staff-card-view';
import { createApiHandler, type Route } from './lib/handler';
import { apiError, json } from './lib/http';
import { lazyQrKey } from './lib/qr-key';
import { verifyQrToken, type QrKey } from './lib/qr-token';
import {
  parseScanRequest,
  refusalForQr,
  SCAN_REFUSAL_STATUS,
  type ScanRefusal,
} from './lib/scan';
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

/**
 * The routes, given a way to get the store, the clock and the QR key. Tests
 * pass fakes; the real handler below uses the defaults for the last two.
 */
export function staffRoutes(
  getStore: () => AppStore,
  now: () => Date = () => new Date(),
  getQrKey: () => Promise<QrKey> = realQrKey,
): Record<string, Route> {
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

    // A staff tablet scanned a QR code (M9.2). Checks, in this order:
    //   body → QR code → staff profile → branch → single use → card.
    // Everything that can't be undone comes LAST: a wrong branch or an
    // expired code never uses up the member's code (no guard is written).
    // Answers the member's stamps and rewards for screen 5 (StaffCardView):
    // never the email, never the member id.
    'POST /staff/scan': async ({ caller, event, log }) => {
      // One small helper so every refusal is answered and logged the same way.
      // `reason` is the exact cause, for the log only (the tablet gets the code).
      const refuse = (refusal: ScanRefusal, reason: string) => {
        log.info('scan refused', { refusal, reason });
        return apiError(SCAN_REFUSAL_STATUS[refusal], refusal);
      };

      const request = parseScanRequest(event.body, event.isBase64Encoded);
      if (!request) {
        log.warn('scan refused', { refusal: 'BAD_REQUEST' });
        return apiError(400, 'BAD_REQUEST');
      }

      const store = getStore();
      // Two independent reads at the same time.
      const [key, profile] = await Promise.all([
        getQrKey(),
        store.getStaffProfile(caller.userId),
      ]);
      // One clock reading for the whole scan: the same "now" decides the
      // expiry, the guard's scannedAt and "today".
      const at = now();

      const qr = verifyQrToken(request.token, key, at);
      if (!qr.ok) return refuse(refusalForQr(qr.reason), qr.reason);

      if (!profile) {
        log.warn('no staff profile');
        return apiError(403, 'NO_STAFF_PROFILE');
      }

      // The tablet's branch, checked HERE on the server: a changed tablet
      // could send any branch id. checkStaffBranch looks at the profile
      // first; the branch is read only if it is one of yours.
      const branch = profile.branchIds.includes(request.branchId)
        ? await store.getBranch(request.branchId)
        : null;
      const branchCheck = checkStaffBranch(profile, request.branchId, branch);
      if (!branchCheck.ok) return refuse('NOT_YOUR_BRANCH', branchCheck.reason);

      // Single use: only the FIRST scan of this code writes its guard.
      const first = await store.claimQrToken({
        tokenId: qr.tokenId,
        memberId: qr.memberId,
        staffId: caller.userId,
        branchId: request.branchId,
        scannedAt: at,
        tokenExpiresAt: qr.expiresAt,
      });
      if (!first) return refuse('QR_ALREADY_USED', 'GUARD_EXISTS');

      const [config, card] = await Promise.all([
        store.getShopConfig(),
        store.getCard(qr.memberId),
      ]);
      // "Today" at THIS branch (each branch stores its own time zone).
      const today = localDate(at, branchCheck.branch.timeZone);
      const view = staffCardView(card, today, config);

      // Numbers and true / false only: no member id, no token, no branch id.
      log.info('scan ok', {
        hasCard: card !== null,
        stamps: view.stamps,
        visitedToday: view.visitedToday,
      });
      return json(200, view);
    },
  };
}

// The real QR key (Secrets Manager, cached 5 minutes), shared code with the
// member API: see lazyQrKey in qr-key.ts. The staff API only CHECKS codes.
const realQrKey = lazyQrKey();

export const handler = createApiHandler({
  fn: 'staff-api',
  requireGroup: 'staff',
  routes: staffRoutes(lazyAppStore()),
});
