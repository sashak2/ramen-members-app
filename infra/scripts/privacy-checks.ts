// Privacy checks (step 18): look at one DEPLOYED stack and check the privacy
// plan there. The CDK tests check the code; this checks what really runs in AWS,
// including things that happen later (for example a Lambda that created its own
// log group, or an email address that reached a log line).
//
// Read-only: it only runs "describe", "get", "list", "filter" and (since M8.4)
// "scan" AWS commands. It reads log events, Cognito users and staff profiles to
// look for personal data, but it never prints that data: only counts and names
// of AWS resources or fields.
import {
  isDisplayName,
  QR_GUARD_MARGIN_SECONDS,
} from '../../api/src/lib/items';
import { SCAN_SESSION_SECONDS } from '../../api/src/lib/stamp';
import { Stage } from '../lib/config';
import { fromTypedItem } from './dynamo-json';

/** Runs one AWS CLI command and returns its JSON answer ({} if it printed nothing). */
export type Aws = (args: string[]) => Promise<unknown>;

/** One line of the report. */
export interface CheckResult {
  ok: boolean;
  name: string;
  detail: string;
}

// Something that looks like an email address.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

// Something that looks like a member QR code (M7: "rq1." + more characters).
// The safe logger turns these into "[qr]", so none should ever be stored.
const QR_TOKEN = /rq1\.[\w-]/i;

// The only attributes a user may have (privacy plan: email only, plus our id).
const ALLOWED_USER_ATTRIBUTES = [
  'sub',
  'email',
  'email_verified',
  'custom:userId',
];

// The only fields a QR guard may have (M9.1: random ids, a branch, times).
const ALLOWED_QR_GUARD_FIELDS = [
  'PK',
  'SK',
  'type',
  'memberId',
  'scannedBy',
  'branchId',
  'scannedAt',
  'expiresAt',
];
// A guard's TTL may be at most this long after its scan (M10.3): the scan
// session (15 min, Add stamp needs it) plus the 60 s margin, plus a minute
// of slack (rounding, clocks). 17 minutes; it was 7 before M10.3. Taken
// from the api code, so the check and the app can't disagree.
export const MAX_QR_GUARD_SECONDS =
  SCAN_SESSION_SECONDS + QR_GUARD_MARGIN_SECONDS + 60;

// The only fields a staff profile may have (M8.1: first name + branch ids).
const ALLOWED_STAFF_FIELDS = [
  'PK',
  'SK',
  'type',
  'userId',
  'displayName',
  'branchIds',
  'createdAt',
  'updatedAt',
];

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_SECONDS = 24 * 60 * 60;

// M10.5: the stamp's records (data model "Full attributes"). Field NAMES
// only; a new field must be added here on purpose, after a privacy look.
const ALLOWED_VISIT_FIELDS = [
  'PK',
  'SK',
  'type',
  'memberId',
  'visitOn',
  'kind',
  'branchId',
  'cardNo',
  'stampNo',
  'eventId',
  'staffId',
  'at',
  'lastVisitBefore',
  'expiresAt',
];
const ALLOWED_LOG_FIELDS = [
  'PK',
  'SK',
  'eventId',
  'at',
  'day',
  'action',
  'memberId',
  'staffId',
  'branchId',
  'cardNo',
  'stampsBefore',
  'stampsAfter',
  'unlocked',
  'lostRewards',
  // In the data model for M11 (reward use) and M12 (Undo):
  'reward',
  'undoesEventId',
  'requestId',
  'GSI1PK',
  'GSI1SK',
  'expiresAt',
];
// Privacy plan: visits 30 days, log rows 2 months (logDays 60), plus a day
// of slack. If the shop raises logDays before real use, change this too.
const MAX_VISIT_SECONDS = (30 + 1) * DAY_SECONDS;
const MAX_LOG_SECONDS = (60 + 1) * DAY_SECONDS;

/**
 * Field names outside `allowed`, and how many items don't expire between
 * their `at` time and `at` + maxSeconds. Values are never reported.
 */
function recordProblems(
  items: Record<string, unknown>[],
  allowed: readonly string[],
  maxSeconds: number,
): string[] {
  const extraFields = new Set<string>();
  let badExpiry = 0;
  for (const item of items) {
    for (const field of Object.keys(item)) {
      if (!allowed.includes(field)) extraFields.add(field);
    }
    const at = Date.parse(String(item.at));
    const expiresAt = item.expiresAt;
    // NaN (no or bad time) fails every comparison, so it counts as bad.
    const ok =
      typeof expiresAt === 'number' &&
      expiresAt * 1000 > at &&
      expiresAt * 1000 - at <= maxSeconds * 1000;
    if (!ok) badExpiry += 1;
  }
  return [
    ...(extraFields.size > 0 ? [`also: ${[...extraFields].join(', ')}`] : []),
    ...(badExpiry > 0 ? [`${badExpiry} without the planned expiry`] : []),
  ];
}

// The parts of AWS's answers that we read. Each answer has many more fields;
// TypeScript only needs to know about the ones we use.
interface StackResources {
  StackResourceSummaries: {
    ResourceType: string;
    PhysicalResourceId: string;
  }[];
}
interface LogGroups {
  logGroups: { logGroupName: string; retentionInDays?: number }[];
}
interface LogEvents {
  events?: { message?: string }[];
}

export async function checkStack(
  stage: Stage,
  aws: Aws,
  now: number = Date.now(),
): Promise<CheckResult[]> {
  const stackName = `RamenApp-${stage}`;
  const isProd = stage === 'prod';
  const results: CheckResult[] = [];
  const check = (name: string, ok: boolean, detail = '') =>
    results.push({ ok, name, detail });

  // 1. The stack exists and its last deploy finished well.
  const stacks = (await aws([
    'cloudformation',
    'describe-stacks',
    '--stack-name',
    stackName,
  ])) as { Stacks: { StackStatus: string }[] };
  const status = stacks.Stacks[0]?.StackStatus ?? 'missing';
  check(
    'Stack is deployed',
    status.endsWith('_COMPLETE') && !status.includes('ROLLBACK'),
    status,
  );

  // Find the real AWS names (physical ids) of the stack's resources by type.
  const resources = (await aws([
    'cloudformation',
    'list-stack-resources',
    '--stack-name',
    stackName,
  ])) as StackResources;
  const idsOf = (type: string) =>
    resources.StackResourceSummaries.filter((r) => r.ResourceType === type).map(
      (r) => r.PhysicalResourceId,
    );

  // 2. Tables: backups (35 days), TTL on expiresAt, deletion protection in prod.
  const tables = idsOf('AWS::DynamoDB::Table');
  check('Two DynamoDB tables', tables.length === 2, `${tables.length} found`);
  for (const table of tables) {
    const short = table.replace(`${stackName}-`, '');
    const backups = (await aws([
      'dynamodb',
      'describe-continuous-backups',
      '--table-name',
      table,
    ])) as {
      ContinuousBackupsDescription?: {
        PointInTimeRecoveryDescription?: { PointInTimeRecoveryStatus?: string };
      };
    };
    const pitr =
      backups.ContinuousBackupsDescription?.PointInTimeRecoveryDescription
        ?.PointInTimeRecoveryStatus ?? 'unknown';
    check(`${short}: point-in-time recovery`, pitr === 'ENABLED', pitr);

    const ttl = (await aws([
      'dynamodb',
      'describe-time-to-live',
      '--table-name',
      table,
    ])) as {
      TimeToLiveDescription?: {
        TimeToLiveStatus?: string;
        AttributeName?: string;
      };
    };
    const ttlStatus = ttl.TimeToLiveDescription?.TimeToLiveStatus ?? 'unknown';
    const ttlField = ttl.TimeToLiveDescription?.AttributeName ?? 'none';
    check(
      `${short}: TTL on expiresAt`,
      ttlStatus === 'ENABLED' && ttlField === 'expiresAt',
      `${ttlStatus}, ${ttlField}`,
    );

    const described = (await aws([
      'dynamodb',
      'describe-table',
      '--table-name',
      table,
    ])) as { Table: { DeletionProtectionEnabled?: boolean } };
    const protectedTable = described.Table.DeletionProtectionEnabled === true;
    check(
      `${short}: deletion protection ${isProd ? 'on' : 'off'}`,
      protectedTable === isProd,
      String(protectedTable),
    );
  }

  // 2b. Staff profiles (M8.4): only a first name and branch ids, never an
  //     email or anything else. A Scan reads the whole (small) table, but the
  //     filter sends back only STAFF# items. Field NAMES and counts are
  //     reported, never a value.
  const appTables = tables.filter((t) => t.includes('AppTable'));
  // One Scan with a filter: DynamoDB still reads the whole (small) table,
  // but sends back only the items whose key starts with `prefix`.
  const scanPrefix = async (
    name: string,
    prefix: string,
    // M10.5: the sort key (VISIT#…) or another table (the log) too.
    keyName: 'PK' | 'SK' = 'PK',
    table: string = appTables[0],
  ) => {
    const scanned = (await aws([
      'dynamodb',
      'scan',
      '--table-name',
      table,
      '--filter-expression',
      `begins_with(${keyName}, :${name})`,
      '--expression-attribute-values',
      JSON.stringify({ [`:${name}`]: { S: prefix } }),
    ])) as { Items?: unknown[] };
    return (scanned.Items ?? []).map((item) => fromTypedItem(item));
  };
  if (appTables.length === 1) {
    const profiles = await scanPrefix('staff', 'STAFF#');
    const extraFields = new Set<string>();
    let badNames = 0;
    for (const profile of profiles) {
      for (const field of Object.keys(profile)) {
        if (!ALLOWED_STAFF_FIELDS.includes(field)) extraFields.add(field);
      }
      const name = profile.displayName;
      if (typeof name !== 'string' || !isDisplayName(name)) badNames += 1;
    }
    const problems = [
      ...(extraFields.size > 0 ? [`also: ${[...extraFields].join(', ')}`] : []),
      ...(badNames > 0 ? [`${badNames} not a first name`] : []),
    ];
    check(
      'Staff profiles hold only a first name + branches',
      problems.length === 0,
      problems.length > 0
        ? problems.join('; ')
        : `${profiles.length} profile${profiles.length === 1 ? '' : 's'}`,
    );
  } else {
    check(
      'Staff profiles hold only a first name + branches',
      false,
      `${appTables.length} App tables found`,
    );
  }

  // 2c. QR guards (M9.4): one per scanned code, only random ids, a branch
  //     and times, and each one expires (TTL) a few minutes after its scan.
  //     Guards whose time is over wait for TTL (usually a few days), so the
  //     count can be more than zero. Field NAMES and counts only.
  if (appTables.length === 1) {
    const guards = await scanPrefix('qr', 'QR#');
    const extraFields = new Set<string>();
    let badExpiry = 0;
    for (const guard of guards) {
      for (const field of Object.keys(guard)) {
        if (!ALLOWED_QR_GUARD_FIELDS.includes(field)) extraFields.add(field);
      }
      const scannedAt = Date.parse(String(guard.scannedAt));
      const expiresAt = guard.expiresAt;
      // A bad scan time is NaN, and every comparison with NaN is false, so
      // such a guard counts as bad too. `typeof` lets TypeScript do the math.
      const okExpiry =
        typeof expiresAt === 'number' &&
        expiresAt * 1000 > scannedAt &&
        expiresAt * 1000 - scannedAt <= MAX_QR_GUARD_SECONDS * 1000;
      if (!okExpiry) badExpiry += 1;
    }
    const problems = [
      ...(extraFields.size > 0 ? [`also: ${[...extraFields].join(', ')}`] : []),
      ...(badExpiry > 0 ? [`${badExpiry} without a short expiry`] : []),
    ];
    check(
      'QR guards hold only ids, a branch and times',
      problems.length === 0,
      problems.length > 0
        ? problems.join('; ')
        : `${guards.length} guard${guards.length === 1 ? '' : 's'}`,
    );
  } else {
    check(
      'QR guards hold only ids, a branch and times',
      false,
      `${appTables.length} App tables found`,
    );
  }

  // 2d. Visits (M10.5): one per member and day, only ids, a branch, numbers
  //     and times, expiring within 30 days (privacy plan). Field NAMES and
  //     counts only.
  if (appTables.length === 1) {
    const visits = await scanPrefix('visit', 'VISIT#', 'SK');
    const problems = recordProblems(
      visits,
      ALLOWED_VISIT_FIELDS,
      MAX_VISIT_SECONDS,
    );
    check(
      'Visits hold only ids, a branch, numbers and times (30 days)',
      problems.length === 0,
      problems.length > 0
        ? problems.join('; ')
        : `${visits.length} visit${visits.length === 1 ? '' : 's'}`,
    );
  } else {
    check(
      'Visits hold only ids, a branch, numbers and times (30 days)',
      false,
      `${appTables.length} App tables found`,
    );
  }

  // 2e. The audit log (M10.5): the same, expiring within 2 months.
  const logTables = tables.filter((t) => t.includes('LogTable'));
  if (logTables.length === 1 && appTables.length === 1) {
    const rows = await scanPrefix('day', 'DAY#', 'PK', logTables[0]);
    const problems = recordProblems(rows, ALLOWED_LOG_FIELDS, MAX_LOG_SECONDS);
    check(
      'Log rows hold only ids, a branch, numbers and times (2 months)',
      problems.length === 0,
      problems.length > 0
        ? problems.join('; ')
        : `${rows.length} log row${rows.length === 1 ? '' : 's'}`,
    );
  } else {
    check(
      'Log rows hold only ids, a branch, numbers and times (2 months)',
      false,
      `${logTables.length} Log tables found`,
    );
  }

  // 3. Log groups: the stack's own ones AND any that Lambda made by itself
  //    (/aws/lambda/...). Every one must expire after 30 days.
  const groups: LogGroups['logGroups'] = [];
  for (const prefix of [`${stackName}-`, `/aws/lambda/${stackName}-`]) {
    const found = (await aws([
      'logs',
      'describe-log-groups',
      '--log-group-name-prefix',
      prefix,
    ])) as LogGroups;
    groups.push(...found.logGroups);
  }
  const wrongRetention = groups.filter((g) => g.retentionInDays !== 30);
  check(
    'Every log group keeps 30 days',
    groups.length > 0 && wrongRetention.length === 0,
    wrongRetention.length > 0
      ? wrongRetention
          .map(
            (g) => `${g.logGroupName}: ${g.retentionInDays ?? 'never expires'}`,
          )
          .join('; ')
      : `${groups.length} log groups`,
  );

  // 4. No email address and no QR code (M7) in any log line of the last
  //    30 days. We count matches per log group and never print the line.
  let eventCount = 0;
  const groupsWithEmails: string[] = [];
  const groupsWithQrCodes: string[] = [];
  for (const group of groups) {
    const found = (await aws([
      'logs',
      'filter-log-events',
      '--log-group-name',
      group.logGroupName,
      '--start-time',
      String(now - THIRTY_DAYS_MS),
    ])) as LogEvents;
    const messages = (found.events ?? []).map((e) => e.message ?? '');
    eventCount += messages.length;
    const matches = messages.filter((m) => EMAIL.test(m)).length;
    if (matches > 0) {
      groupsWithEmails.push(`${group.logGroupName} (${matches} lines)`);
    }
    const qrMatches = messages.filter((m) => QR_TOKEN.test(m)).length;
    if (qrMatches > 0) {
      groupsWithQrCodes.push(`${group.logGroupName} (${qrMatches} lines)`);
    }
  }
  check(
    'No email addresses in the logs (last 30 days)',
    groupsWithEmails.length === 0,
    groupsWithEmails.length > 0
      ? groupsWithEmails.join('; ')
      : `${eventCount} log lines read`,
  );
  check(
    'No QR codes in the logs (last 30 days)',
    groupsWithQrCodes.length === 0,
    groupsWithQrCodes.length > 0
      ? groupsWithQrCodes.join('; ')
      : `${eventCount} log lines read`,
  );

  // 5. API: no access logs (they would store IP addresses), throttling on.
  for (const apiId of idsOf('AWS::ApiGatewayV2::Api')) {
    const apiStage = (await aws([
      'apigatewayv2',
      'get-stage',
      '--api-id',
      apiId,
      '--stage-name',
      '$default',
    ])) as {
      AccessLogSettings?: { DestinationArn?: string };
      DefaultRouteSettings?: {
        ThrottlingRateLimit?: number;
        ThrottlingBurstLimit?: number;
      };
    };
    check('API access logs off', !apiStage.AccessLogSettings?.DestinationArn);
    const rate = apiStage.DefaultRouteSettings?.ThrottlingRateLimit;
    const burst = apiStage.DefaultRouteSettings?.ThrottlingBurstLimit;
    check(
      'API throttled (10 a second, burst 20)',
      rate === 10 && burst === 20,
      `${rate} / ${burst}`,
    );
  }

  // 6. CloudFront: no access logs.
  for (const distributionId of idsOf('AWS::CloudFront::Distribution')) {
    const config = (await aws([
      'cloudfront',
      'get-distribution-config',
      '--id',
      distributionId,
    ])) as { DistributionConfig: { Logging?: { Enabled?: boolean } } };
    check(
      'CloudFront access logs off',
      config.DistributionConfig.Logging?.Enabled !== true,
    );
  }

  // 7. Web bucket: no access logs, no public access.
  for (const bucket of idsOf('AWS::S3::Bucket')) {
    const logging = (await aws([
      's3api',
      'get-bucket-logging',
      '--bucket',
      bucket,
    ])) as { LoggingEnabled?: unknown };
    check('S3 access logs off', logging.LoggingEnabled === undefined);

    const block = (await aws([
      's3api',
      'get-public-access-block',
      '--bucket',
      bucket,
    ])) as { PublicAccessBlockConfiguration?: Record<string, boolean> };
    const settings = Object.values(block.PublicAccessBlockConfiguration ?? {});
    check(
      'Web bucket blocks all public access',
      settings.length === 4 && settings.every((value) => value === true),
    );
  }

  // 8. Cognito: email is the only personal data, codes are sent from Canada,
  //    and real users really store nothing else.
  for (const poolId of idsOf('AWS::Cognito::UserPool')) {
    const pool = (await aws([
      'cognito-idp',
      'describe-user-pool',
      '--user-pool-id',
      poolId,
    ])) as {
      UserPool: {
        SchemaAttributes?: { Name: string; Required?: boolean }[];
        EmailConfiguration?: { SourceArn?: string };
        DeletionProtection?: string;
      };
    };
    // "sub" is Cognito's own random id; every pool requires it.
    const required = (pool.UserPool.SchemaAttributes ?? [])
      .filter((a) => a.Required && a.Name !== 'sub')
      .map((a) => a.Name);
    check(
      'Sign-up asks for the email only',
      required.length === 1 && required[0] === 'email',
      required.join(', '),
    );
    check(
      'Login emails sent by SES in ca-central-1',
      pool.UserPool.EmailConfiguration?.SourceArn?.includes(
        ':ses:ca-central-1:',
      ) === true,
    );
    check(
      `User pool deletion protection ${isProd ? 'on' : 'off'}`,
      (pool.UserPool.DeletionProtection === 'ACTIVE') === isProd,
      pool.UserPool.DeletionProtection ?? 'unknown',
    );

    // Only attribute NAMES are kept here; the values (emails) are never used.
    const users = (await aws([
      'cognito-idp',
      'list-users',
      '--user-pool-id',
      poolId,
    ])) as { Users?: { Attributes?: { Name: string }[] }[] };
    const extra = new Set<string>();
    for (const user of users.Users ?? []) {
      for (const attribute of user.Attributes ?? []) {
        if (!ALLOWED_USER_ATTRIBUTES.includes(attribute.Name)) {
          extra.add(attribute.Name);
        }
      }
    }
    check(
      'Users store only email + our id',
      extra.size === 0,
      extra.size > 0
        ? `also: ${[...extra].join(', ')}`
        : `${users.Users?.length ?? 0} users`,
    );
  }

  return results;
}
