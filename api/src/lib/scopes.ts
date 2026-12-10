// Scopes for API Gateway (M4.3). A scope is a word in the access token's
// "scope" claim. API Gateway can require one per route, so it can refuse a
// member on a staff route BEFORE any of our code runs.
//
// Cognito doesn't put groups into scopes by itself: the pre-token trigger
// adds the scope for each group the user is in. CDK (infra/lib/api.ts)
// imports these names too, so the trigger and the routes always match.

/** Required by every /staff route. "ramen/" = our app's prefix (no spaces allowed). */
export const STAFF_SCOPE = 'ramen/staff';

/** Which Cognito group gives which scope. M14 adds admin → 'ramen/admin'. */
export const GROUP_SCOPES: Readonly<Record<string, string>> = {
  staff: STAFF_SCOPE,
};

/** The scopes for a user's groups. Unknown groups give nothing. */
export function scopesForGroups(groups: readonly string[]): string[] {
  // Object.hasOwn: only our own keys, never inherited names like "toString".
  return groups
    .filter((group) => Object.hasOwn(GROUP_SCOPES, group))
    .map((group) => GROUP_SCOPES[group]);
}
