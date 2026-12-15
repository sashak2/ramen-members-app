// The parts of POST /staff/stamp (M10) that need no AWS: reading the
// request body, checking the "scan session" (the QR guard the scan wrote),
// and the HTTP status of each refusal. The plan of writes is in
// stamp-plan.ts; the route comes in M10.3.

import type { ErrorCode } from './http';
import type { QrGuard } from './items';
import { checkBranchId, checkQrTokenId, checkUserId } from './keys';

/**
 * How long a scan stays usable for Add stamp (M10 decision 3): staff can
 * take the order before tapping the button. The QR guard lives this long too
 * (M10.3), so the privacy plan's "QR guard" line becomes 15 minutes.
 */
export const SCAN_SESSION_SECONDS = 15 * 60;

/** What the tablet sends when staff tap Add stamp. No member id: see below. */
export interface StampRequest {
  /**
   * The scan this stamp belongs to: the QR code's random token id, which is
   * also the QR guard's key. The server finds the member through it, so a
   * changed tablet can't stamp a card it never scanned.
   */
  scanId: string;
  /** The tablet's branch (must be the scan's branch). */
  branchId: string;
  /**
   * A new id (ULID) the tablet makes ONCE per tap and sends again on Try
   * again. It becomes the stamp's event id, so a retry after a lost answer
   * can be recognised as the same stamp, not a second one.
   */
  stampId: string;
}

// A real body is about 100 characters.
export const MAX_STAMP_BODY_LENGTH = 1000;

/**
 * Reads `{"scanId": "...", "branchId": "br1", "stampId": "01J..."}`.
 * null = not that shape (400 BAD_REQUEST). Never throws.
 */
export function parseStampRequest(
  body: string | undefined,
  isBase64Encoded = false,
): StampRequest | null {
  if (typeof body !== 'string') return null;
  const text = isBase64Encoded
    ? Buffer.from(body, 'base64').toString('utf8')
    : body;
  if (text.length > MAX_STAMP_BODY_LENGTH) return null;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { scanId, branchId, stampId } = data as Record<string, unknown>;
  if (!passes(checkQrTokenId, scanId)) return null;
  if (!passes(checkBranchId, branchId)) return null;
  if (!passes(checkUserId, stampId)) return null; // a ULID, like user ids
  return { scanId, branchId, stampId };
}

/**
 * True if `value` is text that the key check accepts. `value is string` is a
 * TYPE GUARD: after `if (passes(…, x))`, TypeScript knows x is a string.
 */
function passes(
  check: (value: string) => string,
  value: unknown,
): value is string {
  if (typeof value !== 'string') return false;
  try {
    check(value);
    return true;
  } catch {
    return false;
  }
}

/** Why a scan session can't be used; the log keeps it, the tablet gets SCAN_EXPIRED. */
export type ScanSessionProblem =
  | 'NO_SCAN' // no guard: never scanned, or TTL already removed it
  | 'OTHER_STAFF' // someone else scanned it
  | 'OTHER_BRANCH' // scanned on a tablet of another branch
  | 'TOO_OLD'; // scanned more than 15 minutes ago

export type ScanSession =
  { ok: true; memberId: string } | { ok: false; problem: ScanSessionProblem };

/**
 * May this staff member, at this branch, stamp the card of this scan now?
 * The member id comes from the guard the SCAN wrote, never from the tablet.
 * (The stamp transaction checks the same three things again, atomically.)
 */
export function checkScanSession(
  guard: QrGuard | null,
  staffId: string,
  branchId: string,
  at: Date,
): ScanSession {
  if (!guard) return { ok: false, problem: 'NO_SCAN' };
  if (guard.scannedBy !== staffId) return { ok: false, problem: 'OTHER_STAFF' };
  if (guard.branchId !== branchId)
    return { ok: false, problem: 'OTHER_BRANCH' };
  if (at.getTime() - guard.scannedAt.getTime() > SCAN_SESSION_SECONDS * 1000) {
    return { ok: false, problem: 'TOO_OLD' };
  }
  return { ok: true, memberId: guard.memberId };
}

/** The refusals Add stamp can answer (each has a message on screen 8c / 5b). */
export type StampRefusal = Extract<
  ErrorCode,
  'SCAN_EXPIRED' | 'ALREADY_VISITED_TODAY' | 'CARD_FULL' | 'NOT_YOUR_BRANCH'
>;

/**
 * 422 = "scan the code again", 409 = the card's state doesn't allow a stamp
 * (already one today; full card), 403 = not your branch (like the scan).
 */
export const STAMP_REFUSAL_STATUS: Record<StampRefusal, number> = {
  SCAN_EXPIRED: 422,
  ALREADY_VISITED_TODAY: 409,
  CARD_FULL: 409,
  NOT_YOUR_BRANCH: 403,
};
