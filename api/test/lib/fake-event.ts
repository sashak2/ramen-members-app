// Builds fake API Gateway events for handler tests (not a test file itself).
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import type { Claims } from '../../src/lib/caller';

export const MEMBER_ID = '01JF0000000000000000000001';
export const STAFF_ID = '01JF0000000000000000000002';

/** Claims of a member's access token, as API Gateway passes them. */
export function memberClaims(extra: Claims = {}): Claims {
  return {
    token_use: 'access',
    userId: MEMBER_ID,
    client_id: 'web-client',
    username: 'cognito-user-1',
    ...extra,
  };
}

/** A staff member: same token, plus the group (in API Gateway's "[a b]" form). */
export function staffClaims(extra: Claims = {}): Claims {
  return memberClaims({
    userId: STAFF_ID,
    'cognito:groups': '[staff]',
    ...extra,
  });
}

/**
 * An event for a route key like 'GET /me/card'. Claims undefined = no
 * authorizer. `body` is the request body as API Gateway passes it (text).
 */
export function fakeEvent(
  routeKey: string,
  claims: Claims | undefined,
  body?: string,
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    routeKey,
    body,
    isBase64Encoded: false,
    requestContext: {
      requestId: 'req-test-1',
      authorizer: claims ? { jwt: { claims, scopes: [] } } : undefined,
    },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

/** Reads the JSON body of an answer. */
export function bodyOf(result: { body?: string }): unknown {
  return JSON.parse(result.body ?? 'null');
}
