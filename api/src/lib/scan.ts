// The parts of POST /staff/scan (M9) that need no AWS: reading the request
// body, and turning each refusal into the answer the tablet gets (the
// messages on design screen 8c). The route itself comes in M9.2.

import type { ErrorCode } from './http';
import { checkBranchId } from './keys';
import type { QrRefusal } from './qr-token';

/** What the tablet sends: the scanned text and the tablet's branch. */
export interface ScanRequest {
  /** The text read from the QR code (checked later by verifyQrToken). */
  token: string;
  /** The branch chosen on this tablet (checked against the staff profile). */
  branchId: string;
}

// A real body is about 140 characters; anything much longer isn't ours.
export const MAX_SCAN_BODY_LENGTH = 1000;

/**
 * Reads the JSON body `{"token": "...", "branchId": "br1"}`. Returns null
 * when it isn't that shape (the route answers 400 BAD_REQUEST). API Gateway can deliver
 * the body base64-encoded (`isBase64Encoded`), so that is decoded first.
 * Never throws: JSON.parse errors are caught here.
 */
export function parseScanRequest(
  body: string | undefined,
  isBase64Encoded = false,
): ScanRequest | null {
  if (typeof body !== 'string') return null;
  const text = isBase64Encoded
    ? Buffer.from(body, 'base64').toString('utf8')
    : body;
  if (text.length > MAX_SCAN_BODY_LENGTH) return null;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null; // not JSON at all
  }
  // `unknown` must be narrowed before use: first "is it an object?"
  // (typeof null is 'object' too, so null is ruled out by hand). A JSON list
  // is an object as well, but it has no token or branchId, so it fails below.
  if (typeof data !== 'object' || data === null) return null;
  // Now TypeScript knows `data` is an object; read the two fields as unknown.
  const { token, branchId } = data as Record<string, unknown>;
  // Any text is accepted here: a QR code from somewhere else (a menu, a
  // website) is still a scan, and verifyQrToken answers it with MALFORMED,
  // so staff see "Not a member card" instead of a technical error.
  if (typeof token !== 'string') return null;
  if (typeof branchId !== 'string' || !isBranchId(branchId)) return null;
  return { token, branchId };
}

function isBranchId(value: string): boolean {
  try {
    checkBranchId(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why a scan was refused, as the tablet sees it. Each one is an ErrorCode
 * (http.ts) with its own message on screen 8c. `Extract` keeps only the
 * listed codes, so a typo here is a type error.
 */
export type ScanRefusal = Extract<
  ErrorCode,
  'NOT_A_MEMBER_CARD' | 'QR_EXPIRED' | 'QR_ALREADY_USED' | 'NOT_YOUR_BRANCH'
>;

/**
 * The HTTP status for each refusal. `Record<ScanRefusal, number>` means
 * every refusal MUST have a line: forgetting one is a type error.
 * 422 = "I understood the request, but this QR code can't be used",
 * 409 = "conflict: this code was already used", 403 = "not allowed here".
 */
export const SCAN_REFUSAL_STATUS: Record<ScanRefusal, number> = {
  NOT_A_MEMBER_CARD: 422,
  QR_EXPIRED: 422,
  QR_ALREADY_USED: 409,
  NOT_YOUR_BRANCH: 403,
};

/**
 * A QR check's reason → what the tablet shows. A changed code (bad
 * signature) and a code that isn't ours at all (malformed) look the same to
 * staff: "Not a member card". Only the log keeps the exact reason.
 */
export function refusalForQr(reason: QrRefusal): ScanRefusal {
  switch (reason) {
    case 'MALFORMED':
    case 'BAD_SIGNATURE':
      return 'NOT_A_MEMBER_CARD';
    case 'EXPIRED':
      return 'QR_EXPIRED';
  }
}

// Branch refusals (NOT_YOUR_BRANCH, UNKNOWN_BRANCH, BRANCH_CLOSED from
// checkStaffBranch) all become NOT_YOUR_BRANCH for the tablet: the fix is
// the same (ask the manager, or change the tablet's branch), and like
// checkStaffBranch the answer says nothing about whether a branch exists or
// is closed. The route (M9.2) logs the exact reason.
