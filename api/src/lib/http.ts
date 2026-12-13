// Small helpers to build HTTP answers, so every function answers the same way.
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

/**
 * The error codes the API can send. The web app shows a message for each
 * (screens 7 and 8c); later steps add more (e.g. ALREADY_VISITED_TODAY in M10).
 */
export type ErrorCode =
  | 'UNAUTHORIZED' // no valid sign-in (401)
  | 'FORBIDDEN' // signed in, but not allowed here, e.g. not staff (403)
  | 'NO_STAFF_PROFILE' // in the staff group, but add-staff wrote no profile (403, M8.2)
  | 'NOT_FOUND' // no such route (404)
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
