// Add a staff member (M8.1): the steps behind `npm run add-staff`.
// The owner / manager runs it on the laptop with their AWS login. It:
//   1. finds the stack's user pool and RamenApp table,
//   2. checks each branch exists and is open,
//   3. finds the person's account (they sign up in the app first),
//   4. writes their STAFF#<userId> / PROFILE item (first name + branches),
//   5. adds them to the Cognito "staff" group (last: the group is the key
//      that opens the scanner, so it's only given once the profile exists).
// Running it again for the same person updates their name and branches.
// All AWS access goes through the injectable `aws` function, so the tests
// run every step against a fake AWS.
import {
  isDisplayName,
  MAX_STAFF_BRANCHES,
  parseBranch,
  parseStaffProfile,
  staffProfileItem,
  type Branch,
  type StaffProfile,
} from '../../api/src/lib/items';
import { branchKey, checkBranchId, staffKey } from '../../api/src/lib/keys';
import { STAGES, type Stage } from '../lib/config';
import { fromTypedItem, toTypedItem } from './dynamo-json';
import type { Aws } from './privacy-checks';

/** The Cognito group that opens the staff API (infra/lib/auth.ts). */
export const STAFF_GROUP = 'staff';

/** What the owner asked for, after checking the command line. */
export interface AddStaffRequest {
  stage: Stage;
  email: string;
  displayName: string;
  branchIds: string[];
}

/** A problem the owner can fix (shown without a stack trace). */
export class AddStaffError extends Error {
  override name = 'AddStaffError';
}

export const USAGE =
  'Usage: add-staff <stage> <email> <first name> <branch id> [more branch ids]\n' +
  "Example: add-staff dev 'aki@example.com' Aki br1 br2";

// A simple shape check; Cognito decides whether the account exists.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Checks the command line. Returns the request, or an error text to show.
 * `AddStaffRequest | { error: string }` is a union: the caller checks
 * `'error' in result` to know which one it got.
 */
export function parseAddStaffArgs(
  args: readonly string[],
): AddStaffRequest | { error: string } {
  // Array destructuring with a "rest" element: the first three values get
  // names, everything after them goes into branchIds.
  const [stage, rawEmail, displayName, ...branchIds] = args;
  const problems: string[] = [];
  if (!STAGES.includes(stage as Stage)) {
    problems.push(`stage must be one of: ${STAGES.join(', ')}`);
  }
  const email = (rawEmail ?? '').trim().toLowerCase();
  if (!EMAIL.test(email))
    problems.push('email must look like name@example.com');
  if (!isDisplayName(displayName ?? '')) {
    problems.push(
      "first name: letters only (also space, - and '), at most 20 characters",
    );
  }
  if (branchIds.length < 1 || branchIds.length > MAX_STAFF_BRANCHES) {
    problems.push(`give 1 to ${MAX_STAFF_BRANCHES} branch ids, e.g. br1`);
  }
  for (const id of branchIds) {
    try {
      checkBranchId(id);
    } catch {
      problems.push(`"${id}" is not a branch id (like br1)`);
    }
  }
  if (new Set(branchIds).size !== branchIds.length) {
    problems.push('a branch id is repeated');
  }
  if (problems.length > 0) return { error: problems.join('\n') };
  return { stage: stage as Stage, email, displayName, branchIds };
}

interface StackResources {
  StackResourceSummaries: {
    LogicalResourceId: string;
    ResourceType: string;
    PhysicalResourceId: string;
  }[];
}

/** The stack's user pool id and RamenApp table name. */
export async function findStaffResources(
  stage: Stage,
  aws: Aws,
): Promise<{ userPoolId: string; appTable: string }> {
  const answer = (await aws([
    'cloudformation',
    'list-stack-resources',
    '--stack-name',
    `RamenApp-${stage}`,
  ])) as StackResources;
  const all = answer.StackResourceSummaries;
  const pools = all.filter((r) => r.ResourceType === 'AWS::Cognito::UserPool');
  // Two tables (App + Log): the logical id from CDK tells them apart.
  const tables = all.filter(
    (r) =>
      r.ResourceType === 'AWS::DynamoDB::Table' &&
      r.LogicalResourceId.includes('AppTable'),
  );
  if (pools.length !== 1 || tables.length !== 1) {
    throw new AddStaffError(
      `RamenApp-${stage} should have 1 user pool and 1 App table ` +
        `(found ${pools.length} and ${tables.length})`,
    );
  }
  return {
    userPoolId: pools[0].PhysicalResourceId,
    appTable: tables[0].PhysicalResourceId,
  };
}

/** Reads one item; undefined = no such item. */
async function getItem(
  aws: Aws,
  table: string,
  key: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  const answer = (await aws([
    'dynamodb',
    'get-item',
    '--table-name',
    table,
    '--key',
    JSON.stringify(toTypedItem(key)),
    '--consistent-read',
  ])) as { Item?: unknown };
  return answer.Item === undefined ? undefined : fromTypedItem(answer.Item);
}

/** True if an AWS CLI error is this AWS error (its name is in the message). */
function isAwsError(error: unknown, name: string): boolean {
  return error instanceof Error && error.message.includes(name);
}

interface CognitoUser {
  UserStatus?: string;
  Enabled?: boolean;
  UserAttributes?: { Name: string; Value: string }[];
}

/** The person's own id (custom:userId), from their Cognito account. */
async function findUserId(
  aws: Aws,
  userPoolId: string,
  request: AddStaffRequest,
): Promise<string> {
  let user: CognitoUser;
  try {
    // The pool signs in with email, so the email works as the user name.
    user = (await aws([
      'cognito-idp',
      'admin-get-user',
      '--user-pool-id',
      userPoolId,
      '--username',
      request.email,
    ])) as CognitoUser;
  } catch (error) {
    if (isAwsError(error, 'UserNotFoundException')) {
      throw new AddStaffError(
        `No account for this email on ${request.stage}. Ask them to sign up ` +
          'in the app first (email + code), then run this again.',
      );
    }
    throw error;
  }
  if (user.Enabled === false) {
    throw new AddStaffError('This account is disabled in Cognito.');
  }
  if (user.UserStatus !== 'CONFIRMED') {
    throw new AddStaffError(
      `This account isn't confirmed yet (${user.UserStatus ?? 'unknown'}). ` +
        'Ask them to finish signing up in the app, then run this again.',
    );
  }
  const userId = user.UserAttributes?.find(
    (a) => a.Name === 'custom:userId',
  )?.Value;
  if (!userId) {
    // The pre-token trigger gives everyone a userId at their first sign-in.
    throw new AddStaffError(
      'This account has no userId yet. Ask them to sign in to the app once, ' +
        'then run this again.',
    );
  }
  return userId;
}

/** What add-staff did, for the summary on screen. */
export interface AddStaffResult {
  userId: string;
  profile: StaffProfile;
  branches: Branch[];
  /** The profile before this run; undefined = a new staff member. */
  before?: StaffProfile;
}

/** Runs the steps. Throws AddStaffError for problems the owner can fix. */
export async function addStaff(
  request: AddStaffRequest,
  aws: Aws,
  now: Date = new Date(),
): Promise<AddStaffResult> {
  const { userPoolId, appTable } = await findStaffResources(request.stage, aws);

  // Every branch must exist and be open, before anything is changed.
  const branches: Branch[] = [];
  for (const branchId of request.branchIds) {
    const item = await getItem(aws, appTable, { ...branchKey(branchId) });
    if (!item) {
      throw new AddStaffError(
        `Branch ${branchId} doesn't exist on ${request.stage}.`,
      );
    }
    const branch = parseBranch(item);
    if (!branch.active) {
      throw new AddStaffError(`${branch.name} (${branchId}) is closed.`);
    }
    branches.push(branch);
  }

  const userId = await findUserId(aws, userPoolId, request);

  // An existing profile keeps its createdAt; its old values are shown.
  const old = await getItem(aws, appTable, { ...staffKey(userId) });
  let before: StaffProfile | undefined;
  try {
    before = old ? parseStaffProfile(old) : undefined;
  } catch {
    before = undefined; // a broken old profile is simply replaced
  }
  const createdAt =
    typeof old?.createdAt === 'string' ? new Date(old.createdAt) : now;
  const profile: StaffProfile = {
    displayName: request.displayName,
    branchIds: request.branchIds,
  };
  const item = staffProfileItem(userId, profile, { createdAt, updatedAt: now });

  await aws([
    'dynamodb',
    'put-item',
    '--table-name',
    appTable,
    '--item',
    JSON.stringify(toTypedItem(item)),
  ]);
  // Adding someone who is already in the group is fine (no error).
  await aws([
    'cognito-idp',
    'admin-add-user-to-group',
    '--user-pool-id',
    userPoolId,
    '--username',
    request.email,
    '--group-name',
    STAFF_GROUP,
  ]);

  return { userId, profile, branches, ...(before ? { before } : {}) };
}

/** The lines shown after a successful run (no email: the owner typed it). */
export function describeAddStaff(
  request: AddStaffRequest,
  result: AddStaffResult,
): string[] {
  const names = result.branches.map((b) => `${b.name} (${b.branchId})`);
  const lines = [
    `${result.before ? 'Updated' : 'Added'} staff member on ${request.stage}: ` +
      `${result.profile.displayName}, userId ${result.userId}`,
    `Branches: ${names.join(', ')}`,
  ];
  if (result.before) {
    lines.push(
      `Before:   ${result.before.displayName}, ${result.before.branchIds.join(', ')}`,
    );
  }
  lines.push(
    'In the "staff" group. They must sign in again (a new token) to use staff mode.',
  );
  return lines;
}
