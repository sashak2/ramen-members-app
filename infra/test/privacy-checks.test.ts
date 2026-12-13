import { describe, expect, it } from 'vitest';
import { Aws, checkStack } from '../scripts/privacy-checks';

const NOW = Date.UTC(2026, 11, 8);
const SECRET_EMAIL = 'member1@example.com';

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
    'dynamodb scan': {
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
    const key = `${args[0]} ${args[1]}`;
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

  it('scans only the App table, for STAFF# items', async () => {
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
    ]);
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
      const { aws } = fakeAws('dev', { 'dynamodb scan': profile(extra) });
      const results = await checkStack('dev', aws, NOW);
      expect(failed(results)).toEqual([
        'Staff profiles hold only a first name + branches',
      ]);
      const line = results.find((r) => !r.ok)!.detail;
      expect(line).toBe(detail);
      expect(line).not.toContain('@');
    },
  );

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
      'dynamodb scan': {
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
