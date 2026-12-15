// Small helpers to build HTTP answers, so every function answers the same way.
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

/**
 * The error codes the API can send. The web app shows a message for each
 * (screens 7 and 8c); later steps add more (e.g. CARD_NOT_FOUND in M13).
 */
export type ErrorCode =
  | 'UNAUTHORIZED' // no valid sign-in (401)
  | 'FORBIDDEN' // signed in, but not allowed here, e.g. not staff (403)
  | 'NO_STAFF_PROFILE' // in the staff group, but add-staff wrote no profile (403, M8.2)
  | 'NOT_FOUND' // no such route (404)
  | 'BAD_REQUEST' // the body isn't what the app sends (400, M9)
  | 'NOT_A_MEMBER_CARD' // scan: not our QR code, or a changed one (422, M9)
  | 'QR_EXPIRED' // scan: the code's time is over (422, M9)
  | 'QR_ALREADY_USED' // scan: this code was scanned before (409, M9)
  | 'NOT_YOUR_BRANCH' // scan: the tablet's branch isn't in your profile (403, M9)
  | 'SCAN_EXPIRED' // stamp: no recent scan of this code by you at this branch (422, M10)
  | 'ALREADY_VISITED_TODAY' // stamp: a stamp or free ramen today already (409, M10)
  | 'CARD_FULL' // stamp: 10 stamps, the free ramen comes next (409, M10)
  | 'SERVER_ERROR'; // our bug or an AWS problem (500)

/** An answer with a JSON body. `unknown` = any value that JSON can hold. */
export function json(
  statusCode: number,
  body: unknown,
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    // no-store: answers hold personal data (a card), so browsers must not cache them.
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

/** An error answer: only a code, never details like an error message or stack. */
export function apiError(
  statusCode: number,
  code: ErrorCode,
): APIGatewayProxyStructuredResultV2 {
  return json(statusCode, { error: code });
}
