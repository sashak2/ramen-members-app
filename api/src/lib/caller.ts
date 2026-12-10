// Who is calling? API Gateway's JWT authorizer has already checked the token
// (signature, expiry, issuer = our user pool, client = our web app) before
// the function runs. It passes the token's claims to the function; this file
// reads the two we need: our own user id and the Cognito groups.

/** A signed-in caller, as the rest of the API sees them. */
export interface Caller {
  /** Our own id (custom:userId, a ULID), added to the access token by the pre-token trigger. */
  userId: string;
  /** Cognito groups, e.g. ['staff']. Empty for members. */
  groups: string[];
}

/** The claims as API Gateway passes them. Values are text, numbers or lists. */
export type Claims = Record<string, string | number | boolean | string[]>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Reads the caller from the claims, or returns null if the token isn't one
 * the API accepts. `Caller | null` is a union: the result is one or the other,
 * and TypeScript makes the code check for null before using it.
 */
export function readCaller(claims: Claims | undefined): Caller | null {
  if (!claims) return null;

  // The authorizer also accepts ID tokens (same issuer and client). The API
  // only takes ACCESS tokens: only they carry our userId claim, and they
  // are the token type meant for calling APIs.
  if (claims.token_use !== 'access') return null;

  const userId = claims.userId;
  if (typeof userId !== 'string' || !ULID.test(userId)) return null;

  return { userId, groups: readGroups(claims['cognito:groups']) };
}

/**
 * HTTP APIs pass a list claim as ONE text like "[staff admin]", not as a list.
 * This accepts both forms, so it keeps working if AWS changes it.
 */
function readGroups(value: Claims[string] | undefined): string[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  return value
    .replace(/^\[|\]$/g, '') // remove the [ ] around the list
    .split(/[\s,]+/) // split on spaces or commas
    .filter((group) => group.length > 0);
}
