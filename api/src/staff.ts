// The staff API: routes under /staff, only for the Cognito "staff" group.
// M8.2: GET /staff/me. M9.2: POST /staff/scan. M10.3: POST /staff/stamp.
// Reward (M11) and Undo (M12) come later. Writes: the QR guard (PutItem on
// QR#… keys) and the stamp transaction (see infra/lib/api.ts for IAM).
import { ulid } from 'ulid';
import type { RewardKind } from './domain/card';
import { localDate, localTime } from './domain/local-date';
import { staffCardView, type StaffCardView } from './domain/staff-card-view';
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
import {
  checkScanSession,
  parseStampRequest,
  STAMP_REFUSAL_STATUS,
  type StampRefusal,
} from './lib/stamp';
import { planStamp, type StampInput } from './lib/stamp-plan';
import { checkStaffBranch } from './lib/staff-access';
import { lazyAppStore, type AppStore } from './lib/store';

/** How often the route plans and writes again after a version conflict. */
export const MAX_STAMP_ATTEMPTS = 3;

/** One branch the tablet may use, as GET /staff/me sends it. */
export interface StaffBranch {
  branchId: string;
  name: string;
  timeZone: string;
}

/** Today's visit, for 5b: "This card got a stamp at 12:41 (by Ken)" (M10.4). */
export interface VisitToday {
  /** The branch's clock time, 'HH:MM'. */
  time: string;
  /** The first name of who gave it; null if unknown (e.g. profile removed). */
  staffName: string | null;
  /** The person scanning now gave it: "(by you)". */
  byYou: boolean;
}

/** What POST /staff/scan answers (M9): screen 5, plus the scan id (M10.3). */
export type ScanAnswer = StaffCardView & {
  /** The QR code's token id: the tablet sends it back with Add stamp. */
  scanId: string;
  /** Set when the member already visited today (M10.4), else null. */
  visit: VisitToday | null;
};

/** What POST /staff/stamp answers when the stamp is saved (screen 5, "Stamp added"). */
export interface StampAnswer {
  /** The card AFTER the stamp, as screen 5 shows it. */
  card: StaffCardView;
  /** The reward this stamp unlocked (ready from the next visit), or null. */
  unlocked: RewardKind | null;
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
  newId: () => string = ulid,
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
      // 5b: when and by whom today's visit was (only when there was one).
      let visit: VisitToday | null = null;
      if (view.visitedToday) {
        const saved = await store.getVisit(qr.memberId, today);
        if (saved?.at) {
          const byYou = saved.staffId === caller.userId;
          // Another staff member's first name (what the admin log shows too).
          const other =
            !byYou && saved.staffId
              ? await store.getStaffProfile(saved.staffId)
              : null;
          visit = {
            time: localTime(saved.at, branchCheck.branch.timeZone),
            staffName: byYou
              ? profile.displayName
              : (other?.displayName ?? null),
            byYou,
          };
        }
      }
      const answer: ScanAnswer = { ...view, scanId: qr.tokenId, visit };
      return json(200, answer);
    },

    // Staff tapped Add stamp (M10.3). Checks, in this order:
    //   body → staff profile → branch → scan session (the QR guard) →
    //   rules (reset, one a day, full card) → ONE transaction.
    // The member id comes from the guard the scan wrote, never from the
    // tablet. The stamp id from the tablet makes a repeated request safe.
    'POST /staff/stamp': async ({ caller, event, log }) => {
      const refuse = (refusal: StampRefusal, reason: string) => {
        log.info('stamp refused', { refusal, reason });
        return apiError(STAMP_REFUSAL_STATUS[refusal], refusal);
      };

      const request = parseStampRequest(event.body, event.isBase64Encoded);
      if (!request) {
        log.warn('stamp refused', { refusal: 'BAD_REQUEST' });
        return apiError(400, 'BAD_REQUEST');
      }

      const store = getStore();
      const profile = await store.getStaffProfile(caller.userId);
      if (!profile) {
        log.warn('no staff profile');
        return apiError(403, 'NO_STAFF_PROFILE');
      }
      // The branch again, like the scan: someone may have been removed from
      // it since, and we need its time zone for "today".
      const branch = profile.branchIds.includes(request.branchId)
        ? await store.getBranch(request.branchId)
        : null;
      const branchCheck = checkStaffBranch(profile, request.branchId, branch);
      if (!branchCheck.ok) return refuse('NOT_YOUR_BRANCH', branchCheck.reason);
      const { timeZone } = branchCheck.branch;

      const at = now();
      const today = localDate(at, timeZone);
      const session = checkScanSession(
        await store.getQrGuard(request.scanId),
        caller.userId,
        request.branchId,
        at,
      );
      if (!session.ok) return refuse('SCAN_EXPIRED', session.problem);
      const { memberId } = session;

      // "Stamp added" for a stamp that is already saved: the tablet sent the
      // same stamp again (e.g. Try again after a lost answer).
      const alreadySaved = async (): Promise<boolean> => {
        const visit = await store.getVisit(memberId, today);
        return visit?.eventId === request.stampId;
      };
      const added = async (unlocked: RewardKind | null, repeated: boolean) => {
        const [config, card] = await Promise.all([
          store.getShopConfig(),
          store.getCard(memberId),
        ]);
        const answer: StampAnswer = {
          card: staffCardView(card, today, config),
          unlocked,
        };
        log.info('stamp added', {
          stamps: answer.card.stamps,
          unlocked: unlocked ?? 'none',
          repeated,
        });
        return json(200, answer);
      };
      const repeatedAnswer = async () => {
        // Which reward did that stamp unlock? Its VISIT knows its number.
        const [config, visit] = await Promise.all([
          store.getShopConfig(),
          store.getVisit(memberId, today),
        ]);
        const unlocked: RewardKind | null =
          visit?.stampNo === config.toppingAt
            ? 'TOPPING'
            : visit?.stampNo === config.ramenAt
              ? 'RAMEN'
              : null;
        return added(unlocked, true);
      };

      // Read → plan → write. A version conflict (another tablet changed the
      // card in between) means: read again and plan again, a few times.
      for (let attempt = 1; attempt <= MAX_STAMP_ATTEMPTS; attempt += 1) {
        const [config, stored] = await Promise.all([
          store.getShopConfig(),
          store.getStoredCard(memberId),
        ]);
        const input: StampInput = {
          memberId,
          staffId: caller.userId,
          branch: { branchId: request.branchId, timeZone },
          scanId: request.scanId,
          stampId: request.stampId,
          resetEventId: newId(),
          requestId: event.requestContext.requestId,
          at,
          config,
          stored,
        };
        const plan = planStamp(input);
        if (!plan.ok) {
          if (
            plan.reason === 'ALREADY_VISITED_TODAY' &&
            (await alreadySaved())
          ) {
            return repeatedAnswer();
          }
          return refuse(plan.reason, plan.reason);
        }

        // The 1st try uses the stamp id as ClientRequestToken; later tries
        // get their own token (their items differ: a new read).
        const token =
          attempt === 1 ? request.stampId : `${request.stampId}-${attempt}`;
        const write = await store.writeStamp(plan, input, token);
        if (write.ok) return added(plan.unlocked ?? null, false);

        // Cancelled. The tablet's earlier request may have saved this stamp.
        if ((write.visit || write.tokenReused) && (await alreadySaved())) {
          return repeatedAnswer();
        }
        if (write.guard) return refuse('SCAN_EXPIRED', 'GUARD_CHANGED');
        if (write.visit) {
          return refuse('ALREADY_VISITED_TODAY', 'VISIT_EXISTS');
        }
        // A version conflict, a busy item or a reused token: try again.
        log.info('stamp retry', {
          attempt,
          card: write.card,
          busy: write.busy,
          tokenReused: write.tokenReused,
        });
      }
      throw new Error('Stamp still conflicting after several tries');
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
