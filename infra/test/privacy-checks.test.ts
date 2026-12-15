import { describe, expect, it } from 'vitest';
import {
  Aws,
  checkStack,
  MAX_QR_GUARD_SECONDS,
} from '../scripts/privacy-checks';

const NOW = Date.UTC(2026, 11, 8);
const SECRET_EMAIL = 'member1@example.com';

// A stamp at 19:30 UTC on Dec 14; expiry times worked out by code.
const STAMPED = '2026-12-14T19:30:00.000Z';
const STAMPED_S = Date.parse(STAMPED) / 1000;
const DAY_S = 24 * 60 * 60;

/** A VISIT item in typed JSON; `extra` adds or replaces fields. */
function visitItem(extra: Record<string, unknown> = {}) {
  return {
    PK: { S: 'MEMBER#01JF0000000000000000000001' },
    SK: { S: 'VISIT#2026-12-14' },
    type: { S: 'VISIT' },
    memberId: { S: '01JF0000000000000000000001' },
    visitOn: { S: '2026-12-14' },
    kind: { S: 'STAMP' },
    branchId: { S: 'br1' },
    cardNo: { N: '1' },
    stampNo: { N: '2' },
    eventId: { S: '01JFSTAMP00000000000000001' },
    staffId: { S: '01JF0000000000000000000002' },
    at: { S: STAMPED },
    lastVisitBefore: { S: '2026-12-13' },
    expiresAt: { N: String(STAMPED_S + 30 * DAY_S) },
    ...extra,
  };
}

/** A STAMP log row in typed JSON. */
function logItem(extra: Record<string, unknown> = {}) {
  return {
    PK: { S: 'DAY#2026-12-14' },
    SK: { S: `${STAMPED}#01JFSTAMP00000000000000001` },
    eventId: { S: '01JFSTAMP00000000000000001' },
    at: { S: STAMPED },
    day: { S: '2026-12-14' },
    action: { S: 'STAMP' },
    memberId: { S: '01JF0000000000000000000001' },
    staffId: { S: '01JF0000000000000000000002' },
    branchId: { S: 'br1' },
    cardNo: { N: '1' },
    stampsBefore: { N: '1' },
    stampsAfter: { N: '2' },
    requestId: { S: 'req-1' },
    GSI1PK: { S: 'MEMBER#01JF0000000000000000000001' },
    GSI1SK: { S: `${STAMPED}#01JFSTAMP00000000000000001` },
    expiresAt: { N: String(STAMPED_S + 60 * DAY_S) },
    ...extra,
  };
}

// A fake AWS: answers like a healthy, privacy-friendly stack.
// "changes" lets a test break one answer, keyed by "service command".
function fakeAws(stage: 'dev' | 'prod', changes: Record<string, unknown> = {}) {
  const stack = `RamenApp-${stage}`;
  const isProd = stage === 'prod';
  const answers: Record<string, unknown> = {
    'cloudformation describe-stacks': {
      Stacks: [{ StackStatus: 'UPDATE_COMPLETE' }],
    },
    'cloudformation list-stack-resources': {
      StackResourceSummaries: [
        {
          ResourceType: 'AWS::DynamoDB::Table',
          PhysicalResourceId: `${stack}-AppTable-1`,
        },
        {
          ResourceType: 'AWS::DynamoDB::Table',
          PhysicalResourceId: `${stack}-LogTable-2`,
        },
        {
          ResourceType: 'AWS::ApiGatewayV2::Api',
          PhysicalResourceId: 'api123',
        },
        {
          ResourceType: 'AWS::CloudFront::Distribution',
          PhysicalResourceId: 'E123',
        },
        { ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: 'bucket-1' },
        {
          ResourceType: 'AWS::Cognito::UserPool',
          PhysicalResourceId: 'ca-central-1_abc',
        },
      ],
    },
    'dynamodb describe-continuous-backups': {
      ContinuousBackupsDescription: {
        PointInTimeRecoveryDescription: {
          PointInTimeRecoveryStatus: 'ENABLED',
        },
      },
    },
    'dynamodb describe-time-to-live': {
      TimeToLiveDescription: {
        TimeToLiveStatus: 'ENABLED',
        AttributeName: 'expiresAt',
      },
    },
    'dynamodb describe-table': { Table: { DeletionProtectionEnabled: isProd } },
    'logs describe-log-groups': {
      logGroups: [
        { logGroupName: `${stack}-HealthLogs-1`, retentionInDays: 30 },
      ],
    },
    'logs filter-log-events': {
      events: [
        { message: 'START RequestId: 1' },
        { message: '{"message":"userId created"}' },
      ],
    },
    'apigatewayv2 get-stage': {
      DefaultRouteSettings: {
        ThrottlingRateLimit: 10,
        ThrottlingBurstLimit: 20,
      },
    },
    'cloudfront get-distribution-config': {
      DistributionConfig: { Logging: { Enabled: false } },
    },
    's3api get-bucket-logging': {},
    's3api get-public-access-block': {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    },
    'cognito-idp describe-user-pool': {
      UserPool: {
        SchemaAttributes: [
          { Name: 'sub', Required: true },
          { Name: 'email', Required: true },
          { Name: 'phone_number', Required: false },
        ],
        EmailConfiguration: {
          SourceArn:
            'arn:aws:ses:ca-central-1:111111111111:identity/sender@example.com',
        },
        DeletionProtection: isProd ? 'ACTIVE' : 'INACTIVE',
      },
    },
    // Typed JSON, as the AWS CLI answers a scan (M8.4): one staff profile.
    'dynamodb scan STAFF#': {
      Items: [
        {
          PK: { S: 'STAFF#01JF0000000000000000000002' },
          SK: { S: 'PROFILE' },
          type: { S: 'STAFF' },
          userId: { S: '01JF0000000000000000000002' },
          displayName: { S: 'Aki' },
          branchIds: { L: [{ S: 'br1' }, { S: 'br2' }] },
          createdAt: { S: '2026-12-13T20:00:00.000Z' },
          updatedAt: { S: '2026-12-13T20:00:00.000Z' },
        },
      ],
    },
    // M10.5: one stamp's VISIT and its log row, as M10.3 writes them.
    'dynamodb scan VISIT#': { Items: [visitItem()] },
    'dynamodb scan DAY#': { Items: [logItem()] },
    // M9.4: one QR guard, scanned 10 s ago, expiring 70 s after its scan.
    'dynamodb scan QR#': {
      Items: [
        {
          PK: { S: 'QR#AbCd_EfGh-IjKlMn' },
          SK: { S: 'QR' },
          type: { S: 'QR' },
          memberId: { S: '01JF0000000000000000000001' },
          scannedBy: { S: '01JF0000000000000000000002' },
          branchId: { S: 'br1' },
          scannedAt: { S: '2026-12-14T19:31:50.000Z' },
          expiresAt: { N: String(Date.parse('2026-12-14T19:33:00Z') / 1000) },
        },
      ],
    },
    'cognito-idp list-users': {
      Users: [
        {
          Attributes: [
            { Name: 'sub', Value: 'abc' },
            { Name: 'email', Value: SECRET_EMAIL },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'custom:userId', Value: '01JF0000000000000000000000' },
          ],
        },
      ],
    },
    ...changes,
  };
  const calls: string[][] = [];
  const aws: Aws = async (args) => {
    calls.push(args);
    let key = `${args[0]} ${args[1]}`;
    // A scan is answered by the key prefix it filters on (STAFF# or QR#).
    if (key === 'dynamodb scan') {
      const values = JSON.parse(args[7]) as Record<string, { S: string }>;
      key += ` ${Object.values(values)[0].S}`;
    }
    if (!(key in answers)) throw new Error(`unexpected command: ${key}`);
    return answers[key];
  };
  return { aws, calls };
}

const failed = (results: { ok: boolean; name: string }[]) =>
  results.filter((r) => !r.ok).map((r) => r.name);

describe.each(['dev', 'prod'] as const)('privacy checks (%s)', (stage) => {
  it('passes for a healthy stack', async () => {
    const results = await checkStack(stage, fakeAws(stage).aws, NOW);
    expect(failed(results)).toEqual([]);
    expect(results.length).toBeGreaterThan(15);
  });

  it('only reads (describe, get, list, filter, scan commands)', async () => {
    const { aws, calls } = fakeAws(stage);
    await checkStack(stage, aws, NOW);
    for (const args of calls) {
      expect(args[1]).toMatch(/^((describe|get|list|filter)-|scan$)/);
    }
  });

  // M10.5 (changed on purpose): also VISIT# items and the log table's rows.
  it('scans the App table for STAFF#, QR# and VISIT# items, the log for DAY# rows', async () => {
    const { aws, calls } = fakeAws(stage);
    const results = await checkStack(stage, aws, NOW);
    const scans = calls.filter((args) => args[1] === 'scan');
    expect(scans).toStrictEqual([
      [
        'dynamodb',
        'scan',
        '--table-name',
        `RamenApp-${stage}-AppTable-1`,
        '--filter-expression',
        'begins_with(PK, :staff)',
        '--expression-attribute-values',
        '{":staff":{"S":"STAFF#"}}',
      ],
      [
        'dynamodb',
        'scan',
        '--table-name',
        `RamenApp-${stage}-AppTable-1`,
        '--filter-expression',
        'begins_with(PK, :qr)',
        '--expression-attribute-values',
        '{":qr":{"S":"QR#"}}',
      ],
      [
        'dynamodb',
        'scan',
        '--table-name',
        `RamenApp-${stage}-AppTable-1`,
        '--filter-expression',
        'begins_with(SK, :visit)',
        '--expression-attribute-values',
        '{":visit":{"S":"VISIT#"}}',
      ],
      [
        'dynamodb',
        'scan',
        '--table-name',
        `RamenApp-${stage}-LogTable-2`,
        '--filter-expression',
        'begins_with(PK, :day)',
        '--expression-attribute-values',
        '{":day":{"S":"DAY#"}}',
      ],
    ]);
    expect(results.find((r) => r.name.startsWith('QR guards'))).toStrictEqual({
      ok: true,
      name: 'QR guards hold only ids, a branch and times',
      detail: '1 guard',
    });
    expect(
      results.find((r) => r.name.startsWith('Staff profiles')),
    ).toStrictEqual({
      ok: true,
      name: 'Staff profiles hold only a first name + branches',
      detail: '1 profile',
    });
  });
});

describe('privacy checks find problems', () => {
  const profile = (extra: Record<string, unknown>) => ({
    Items: [
      {
        PK: { S: 'STAFF#01JF0000000000000000000002' },
        SK: { S: 'PROFILE' },
        displayName: { S: 'Aki' },
        branchIds: { L: [{ S: 'br1' }] },
        ...extra,
      },
    ],
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an email field', { email: { S: SECRET_EMAIL } }, 'also: email'],
    ['a phone field', { phone: { S: '604-555-0100' } }, 'also: phone'],
    [
      'an email as the name',
      { displayName: { S: SECRET_EMAIL } },
      '1 not a first name',
    ],
    ['no name', { displayName: { N: '7' } }, '1 not a first name'],
  ])(
    'a staff profile with %s, without printing it',
    async (_, extra, detail) => {
      const { aws } = fakeAws('dev', {
        'dynamodb scan STAFF#': profile(extra),
      });
      const results = await checkStack('dev', aws, NOW);
      expect(failed(results)).toEqual([
        'Staff profiles hold only a first name + branches',
      ]);
      const line = results.find((r) => !r.ok)!.detail;
      expect(line).toBe(detail);
      expect(line).not.toContain('@');
    },
  );

  const guard = (extra: Record<string, unknown>) => ({
    Items: [
      {
        PK: { S: 'QR#AbCd_EfGh-IjKlMn' },
        SK: { S: 'QR' },
        type: { S: 'QR' },
        memberId: { S: '01JF0000000000000000000001' },
        scannedBy: { S: '01JF0000000000000000000002' },
        branchId: { S: 'br1' },
        scannedAt: { S: '2026-12-14T19:31:50.000Z' },
        // The 15-minute scan session + the 60 s margin, like the real
        // guards since M10.3.
        expiresAt: { N: String(scanned + 960) },
        ...extra,
      },
    ],
  });
  // 19:31:50 UTC in Unix seconds, worked out by code (M9.1 lesson 1).
  const scanned = Date.parse('2026-12-14T19:31:50Z') / 1000;

  it.each<[string, Record<string, unknown>, string]>([
    ['an email field', { email: { S: SECRET_EMAIL } }, 'also: email'],
    ['the QR code itself', { token: { S: 'rq1.x' } }, 'also: token'],
    ['no expiry', { expiresAt: { S: 'soon' } }, '1 without a short expiry'],
    [
      'an expiry a day later',
      { expiresAt: { N: String(scanned + 86400) } },
      '1 without a short expiry',
    ],
    [
      'an expiry before the scan',
      { expiresAt: { N: String(scanned - 1) } },
      '1 without a short expiry',
    ],
    [
      'no scan time',
      { scannedAt: { S: 'yesterday' } },
      '1 without a short expiry',
    ],
  ])('a QR guard with %s, without printing it', async (_, extra, detail) => {
    const { aws } = fakeAws('dev', { 'dynamodb scan QR#': guard(extra) });
    const results = await checkStack('dev', aws, NOW);
    expect(failed(results)).toEqual([
      'QR guards hold only ids, a branch and times',
    ]);
    const line = results.find((r) => !r.ok)!.detail;
    expect(line).toBe(detail);
    expect(line).not.toMatch(/@|rq1/);
  });

  it('a QR guard expiring exactly 17 minutes after its scan is still fine (M10.3)', async () => {
    expect(MAX_QR_GUARD_SECONDS).toBe(17 * 60);
    const { aws } = fakeAws('dev', {
      'dynamodb scan QR#': guard({ expiresAt: { N: String(scanned + 1020) } }),
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([]);
  });

  it('a QR guard expiring 17 minutes + 1 s after its scan fails (M10.3)', async () => {
    const { aws } = fakeAws('dev', {
      'dynamodb scan QR#': guard({ expiresAt: { N: String(scanned + 1021) } }),
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([
      'QR guards hold only ids, a branch and times',
    ]);
  });

  it('no QR guards yet is fine ("0 guards")', async () => {
    const { aws } = fakeAws('dev', { 'dynamodb scan QR#': { Items: [] } });
    const results = await checkStack('dev', aws, NOW);
    expect(results.find((r) => r.name.startsWith('QR guards'))).toMatchObject({
      ok: true,
      detail: '0 guards',
    });
  });

  it('no App table: the staff check fails (it can not look)', async () => {
    const { aws } = fakeAws('dev', {
      'cloudformation list-stack-resources': {
        StackResourceSummaries: [
          {
            ResourceType: 'AWS::DynamoDB::Table',
            PhysicalResourceId: 'RamenApp-dev-LogTable-2',
          },
        ],
      },
    });
    const results = await checkStack('dev', aws, NOW);
    expect(
      results.find((r) => r.name.startsWith('Staff profiles')),
    ).toMatchObject({
      ok: false,
      detail: '0 App tables found',
    });
    expect(results.find((r) => r.name.startsWith('QR guards'))).toMatchObject({
      ok: false,
      detail: '0 App tables found',
    });
  });

  it('a log group that never expires', async () => {
    const { aws } = fakeAws('dev', {
      'logs describe-log-groups': {
        logGroups: [{ logGroupName: '/aws/lambda/RamenApp-dev-Fn-1' }],
      },
    });
    const results = await checkStack('dev', aws, NOW);
    expect(failed(results)).toEqual(['Every log group keeps 30 days']);
    expect(results.find((r) => !r.ok)?.detail).toContain('never expires');
  });

  it('an email address in a log line, without printing it', async () => {
    const { aws } = fakeAws('dev', {
      'logs filter-log-events': {
        events: [{ message: `sign-in for ${SECRET_EMAIL}` }],
      },
    });
    const results = await checkStack('dev', aws, NOW);
    expect(failed(results)).toEqual([
      'No email addresses in the logs (last 30 days)',
    ]);
    expect(JSON.stringify(results)).not.toContain(SECRET_EMAIL);
  });

  it('a QR code in a log line, without printing it (M7)', async () => {
    const token =
      'rq1.01JF0000000000000000000001.1797070320.AQIDBAUGBwgJCgsM.' +
      'I4eGf_SlMjdbK_DQs7YCsK4AFID08-ugzNW8VuM2d64';
    const { aws } = fakeAws('dev', {
      'logs filter-log-events': {
        events: [
          { message: '{"message":"qr issued","validSeconds":60}' },
          { message: `scanned ${token}` },
        ],
      },
    });
    const results = await checkStack('dev', aws, NOW);
    expect(failed(results)).toEqual(['No QR codes in the logs (last 30 days)']);
    expect(results.find((r) => !r.ok)?.detail).toContain('(1 lines)');
    expect(JSON.stringify(results)).not.toContain('rq1.');
  });

  it('a QR code in capitals is found too', async () => {
    const { aws } = fakeAws('dev', {
      'logs filter-log-events': {
        events: [{ message: 'SCANNED RQ1.01JF0000000000000000000001.179' }],
      },
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([
      'No QR codes in the logs (last 30 days)',
    ]);
  });

  it('a hidden QR code ("[qr]") is fine', async () => {
    const { aws } = fakeAws('dev', {
      'logs filter-log-events': {
        events: [{ message: '{"message":"refused [qr]","qr":"[redacted]"}' }],
      },
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([]);
  });

  it('a user with more personal data than the email', async () => {
    const { aws } = fakeAws('dev', {
      // Typed JSON, as the AWS CLI answers a scan (M8.4): one staff profile.
      'dynamodb scan STAFF#': {
        Items: [
          {
            PK: { S: 'STAFF#01JF0000000000000000000002' },
            SK: { S: 'PROFILE' },
            type: { S: 'STAFF' },
            userId: { S: '01JF0000000000000000000002' },
            displayName: { S: 'Aki' },
            branchIds: { L: [{ S: 'br1' }, { S: 'br2' }] },
            createdAt: { S: '2026-12-13T20:00:00.000Z' },
            updatedAt: { S: '2026-12-13T20:00:00.000Z' },
          },
        ],
      },
      'cognito-idp list-users': {
        Users: [{ Attributes: [{ Name: 'email' }, { Name: 'phone_number' }] }],
      },
    });
    const results = await checkStack('dev', aws, NOW);
    expect(failed(results)).toEqual(['Users store only email + our id']);
    expect(results.find((r) => !r.ok)?.detail).toBe('also: phone_number');
  });

  it('access logs turned on (API, CloudFront, S3)', async () => {
    const { aws } = fakeAws('dev', {
      'apigatewayv2 get-stage': {
        AccessLogSettings: {
          DestinationArn: 'arn:aws:logs:ca-central-1:1:log-group:x',
        },
        DefaultRouteSettings: {
          ThrottlingRateLimit: 10,
          ThrottlingBurstLimit: 20,
        },
      },
      'cloudfront get-distribution-config': {
        DistributionConfig: { Logging: { Enabled: true } },
      },
      's3api get-bucket-logging': { LoggingEnabled: { TargetBucket: 'logs' } },
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([
      'API access logs off',
      'CloudFront access logs off',
      'S3 access logs off',
    ]);
  });

  it('prod without deletion protection, TTL or backups', async () => {
    const { aws } = fakeAws('prod', {
      'dynamodb describe-table': {
        Table: { DeletionProtectionEnabled: false },
      },
      'dynamodb describe-time-to-live': {
        TimeToLiveDescription: { TimeToLiveStatus: 'DISABLED' },
      },
      'dynamodb describe-continuous-backups': {},
    });
    const names = failed(await checkStack('prod', aws, NOW));
    expect(names).toHaveLength(6); // 3 problems x 2 tables
    expect(names).toContain('AppTable-1: deletion protection on');
  });

  it('a stack whose last deploy rolled back', async () => {
    const { aws } = fakeAws('prod', {
      'cloudformation describe-stacks': {
        Stacks: [{ StackStatus: 'UPDATE_ROLLBACK_COMPLETE' }],
      },
    });
    expect(failed(await checkStack('prod', aws, NOW))).toEqual([
      'Stack is deployed',
    ]);
  });

  it('login emails sent from outside Canada', async () => {
    const { aws } = fakeAws('dev', {
      'cognito-idp describe-user-pool': {
        UserPool: {
          SchemaAttributes: [{ Name: 'email', Required: true }],
          EmailConfiguration: {
            SourceArn: 'arn:aws:ses:us-east-1:1:identity/x',
          },
          DeletionProtection: 'INACTIVE',
        },
      },
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([
      'Login emails sent by SES in ca-central-1',
    ]);
  });
});

describe('visits and log rows (M10.5)', () => {
  const VISITS = 'Visits hold only ids, a branch, numbers and times (30 days)';
  const LOGS = 'Log rows hold only ids, a branch, numbers and times (2 months)';

  it('reports counts when all is fine', async () => {
    const results = await checkStack('dev', fakeAws('dev').aws, NOW);
    expect(results.find((r) => r.name === VISITS)).toMatchObject({
      ok: true,
      detail: '1 visit',
    });
    expect(results.find((r) => r.name === LOGS)).toMatchObject({
      ok: true,
      detail: '1 log row',
    });
  });

  it.each<
    [string, string, Record<string, unknown>, Record<string, unknown>, string]
  >([
    [
      'a visit with an email field',
      VISITS,
      { email: { S: SECRET_EMAIL } },
      {},
      'also: email',
    ],
    [
      'a visit kept 31 days + 1 s',
      VISITS,
      { expiresAt: { N: String(STAMPED_S + 31 * DAY_S + 1) } },
      {},
      '1 without the planned expiry',
    ],
    [
      'a visit without a time',
      VISITS,
      { at: { S: 'today' } },
      {},
      '1 without the planned expiry',
    ],
    [
      'a visit expiring before its time',
      VISITS,
      { expiresAt: { N: String(STAMPED_S - 1) } },
      {},
      '1 without the planned expiry',
    ],
    [
      'a log row with a name',
      LOGS,
      {},
      { displayName: { S: 'Aki' } },
      'also: displayName',
    ],
    [
      'a log row kept 61 days + 1 s',
      LOGS,
      {},
      { expiresAt: { N: String(STAMPED_S + 61 * DAY_S + 1) } },
      '1 without the planned expiry',
    ],
    [
      'a log row that never expires',
      LOGS,
      {},
      { expiresAt: { S: 'never' } },
      '1 without the planned expiry',
    ],
  ])(
    '%s fails, without printing values',
    async (_n, name, visit, log, detail) => {
      const { aws } = fakeAws('dev', {
        'dynamodb scan VISIT#': { Items: [visitItem(visit)] },
        'dynamodb scan DAY#': { Items: [logItem(log)] },
      });
      const results = await checkStack('dev', aws, NOW);
      expect(failed(results)).toEqual([name]);
      const line = results.find((r) => !r.ok)!.detail;
      expect(line).toBe(detail);
      expect(line).not.toMatch(/@|Aki/);
    },
  );

  it('exactly 31 and 61 days are still fine', async () => {
    const { aws } = fakeAws('dev', {
      'dynamodb scan VISIT#': {
        Items: [
          visitItem({ expiresAt: { N: String(STAMPED_S + 31 * DAY_S) } }),
        ],
      },
      'dynamodb scan DAY#': {
        Items: [logItem({ expiresAt: { N: String(STAMPED_S + 61 * DAY_S) } })],
      },
    });
    expect(failed(await checkStack('dev', aws, NOW))).toEqual([]);
  });

  it('allows a CARD_RESET row with lostRewards, and no rows at all', async () => {
    const reset = logItem({
      action: { S: 'CARD_RESET' },
      lostRewards: { L: [{ S: 'TOPPING' }] },
    });
    const withReset = fakeAws('dev', {
      'dynamodb scan DAY#': { Items: [reset] },
    });
    expect(failed(await checkStack('dev', withReset.aws, NOW))).toEqual([]);
    const empty = fakeAws('dev', {
      'dynamodb scan VISIT#': { Items: [] },
      'dynamodb scan DAY#': { Items: [] },
    });
    const results = await checkStack('dev', empty.aws, NOW);
    expect(failed(results)).toEqual([]);
    expect(results.find((r) => r.name === LOGS)?.detail).toBe('0 log rows');
  });

  it('counts all checks: 24 since M10.5', async () => {
    expect(await checkStack('dev', fakeAws('dev').aws, NOW)).toHaveLength(24);
  });
});
