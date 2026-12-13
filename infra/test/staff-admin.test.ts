// add-staff (M8.1) against a fake AWS that remembers what was written.
import { describe, expect, it } from 'vitest';
import { parseStaffProfile } from '../../api/src/lib/items';
import { fromTypedItem, toTypedItem } from '../scripts/dynamo-json';
import type { Aws } from '../scripts/privacy-checks';
import {
  addStaff,
  AddStaffError,
  describeAddStaff,
  parseAddStaffArgs,
  type AddStaffRequest,
} from '../scripts/staff-admin';

const USER = '01JF0000000000000000000001';
const POOL = 'ca-central-1_Dev123';
const TABLE = 'RamenApp-dev-DataAppTable1234-ABCD';
const LOG_TABLE = 'RamenApp-dev-DataLogTable5678-EFGH';
const NOW = new Date('2026-12-14T18:00:00Z');

interface FakeUser {
  UserStatus: string;
  Enabled: boolean;
  userId?: string;
}

/** A fake AWS: one stack, a user pool with users and groups, one table. */
function fakeAws(
  options: {
    users?: Record<string, FakeUser>;
    items?: Record<string, unknown>[];
    pools?: number;
  } = {},
) {
  const users: Record<string, FakeUser> = options.users ?? {
    'aki@example.com': { UserStatus: 'CONFIRMED', Enabled: true, userId: USER },
  };
  const groups: Record<string, string[]> = {};
  const table = new Map<string, Record<string, unknown>>();
  const keyOf = (item: Record<string, unknown>) => `${item.PK}|${item.SK}`;
  for (const item of options.items ?? [
    branch('br1', 'Branch 1', true),
    branch('br2', 'Branch 2', true),
    branch('br9', 'Branch 9', false),
  ]) {
    table.set(keyOf(item), item);
  }
  const calls: string[] = [];

  const aws: Aws = async (args) => {
    const command = `${args[0]} ${args[1]}`;
    calls.push(command);
    // Reads a named option: arg('--table-name') → the value after it.
    const arg = (name: string) => args[args.indexOf(name) + 1];
    switch (command) {
      case 'cloudformation list-stack-resources':
        expect(arg('--stack-name')).toBe('RamenApp-dev');
        return {
          StackResourceSummaries: [
            ...Array.from({ length: options.pools ?? 1 }, () => ({
              LogicalResourceId: 'AuthUserPool1234',
              ResourceType: 'AWS::Cognito::UserPool',
              PhysicalResourceId: POOL,
            })),
            {
              LogicalResourceId: 'DataLogTable5678',
              ResourceType: 'AWS::DynamoDB::Table',
              PhysicalResourceId: LOG_TABLE,
            },
            {
              LogicalResourceId: 'DataAppTable1234',
              ResourceType: 'AWS::DynamoDB::Table',
              PhysicalResourceId: TABLE,
            },
          ],
        };
      case 'dynamodb get-item': {
        expect(arg('--table-name')).toBe(TABLE);
        expect(args).toContain('--consistent-read');
        const key = fromTypedItem(JSON.parse(arg('--key')));
        const item = table.get(keyOf(key));
        return item ? { Item: toTypedItem(item) } : {};
      }
      case 'dynamodb put-item': {
        expect(arg('--table-name')).toBe(TABLE);
        const item = fromTypedItem(JSON.parse(arg('--item')));
        table.set(keyOf(item), item);
        return {};
      }
      case 'cognito-idp admin-get-user': {
        expect(arg('--user-pool-id')).toBe(POOL);
        const user = users[arg('--username')];
        if (!user) {
          throw new Error(
            'Command failed: aws cognito-idp admin-get-user\n' +
              'An error occurred (UserNotFoundException) when calling the AdminGetUser operation: User does not exist.',
          );
        }
        return {
          Username: 'a1b2c3',
          UserStatus: user.UserStatus,
          Enabled: user.Enabled,
          UserAttributes: [
            { Name: 'email', Value: arg('--username') },
            { Name: 'sub', Value: 'a1b2c3' },
            ...(user.userId
              ? [{ Name: 'custom:userId', Value: user.userId }]
              : []),
          ],
        };
      }
      case 'cognito-idp admin-add-user-to-group': {
        expect(arg('--user-pool-id')).toBe(POOL);
        const name = arg('--username');
        groups[name] = [...(groups[name] ?? []), arg('--group-name')];
        return {};
      }
      default:
        throw new Error(`unexpected command: ${command}`);
    }
  };
  const profile = () => table.get(`STAFF#${USER}|PROFILE`);
  return { aws, calls, groups, table, profile };
}

function branch(branchId: string, name: string, active: boolean) {
  return {
    PK: `BRANCH#${branchId}`,
    SK: 'PROFILE',
    type: 'BRANCH',
    branchId,
    name,
    timeZone: 'America/Vancouver',
    active,
  };
}

const REQUEST: AddStaffRequest = {
  stage: 'dev',
  email: 'aki@example.com',
  displayName: 'Aki',
  branchIds: ['br1', 'br2'],
};

describe('parseAddStaffArgs', () => {
  it('reads stage, email, first name and the branch ids', () => {
    expect(
      parseAddStaffArgs(['dev', ' Aki@Example.COM ', 'Aki', 'br1', 'br2']),
    ).toStrictEqual({
      stage: 'dev',
      email: 'aki@example.com', // trimmed + lower-cased, like the app does
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
  });

  it.each<[string, string[], string]>([
    ['no arguments', [], 'stage must be one of: dev, prod'],
    ['a wrong stage', ['test', 'a@b.co', 'Aki', 'br1'], 'stage must be one of'],
    ['a bad email', ['dev', 'aki', 'Aki', 'br1'], 'email must look like'],
    [
      'an email without a dot',
      ['dev', 'aki@example', 'Aki', 'br1'],
      'email must look like',
    ],
    [
      'an email with a space',
      ['dev', 'a ki@example.com', 'Aki', 'br1'],
      'email must look like',
    ],
    ['an email as the name', ['dev', 'a@b.co', 'a@b.co', 'br1'], 'first name:'],
    ['digits in the name', ['dev', 'a@b.co', 'Aki2', 'br1'], 'first name:'],
    ['no branch', ['dev', 'a@b.co', 'Aki'], 'give 1 to 20 branch ids'],
    [
      'a bad branch id',
      ['dev', 'a@b.co', 'Aki', 'Br#1'],
      '"Br#1" is not a branch id',
    ],
    [
      'a repeated branch',
      ['dev', 'a@b.co', 'Aki', 'br1', 'br1'],
      'a branch id is repeated',
    ],
    // PowerShell splits br1,br2 into two arguments, but a quoted 'br1,br2' stays one:
    [
      'comma-separated ids',
      ['dev', 'a@b.co', 'Aki', 'br1,br2'],
      '"br1,br2" is not a branch id',
    ],
  ])('refuses %s', (_, args, message) => {
    const result = parseAddStaffArgs(args);
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toContain(message);
  });

  it('lists every problem at once', () => {
    const result = parseAddStaffArgs(['qa', 'x', '1', 'BR']);
    expect((result as { error: string }).error.split('\n')).toHaveLength(4);
  });
});

describe('addStaff', () => {
  it('writes the profile, then adds the user to the staff group', async () => {
    const fake = fakeAws();
    const result = await addStaff(REQUEST, fake.aws, NOW);

    expect(result.userId).toBe(USER);
    expect(result.before).toBeUndefined();
    expect(result.branches.map((b) => b.name)).toStrictEqual([
      'Branch 1',
      'Branch 2',
    ]);
    expect(fake.profile()).toStrictEqual({
      PK: `STAFF#${USER}`,
      SK: 'PROFILE',
      type: 'STAFF',
      userId: USER,
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
      createdAt: '2026-12-14T18:00:00.000Z',
      updatedAt: '2026-12-14T18:00:00.000Z',
    });
    expect(fake.groups['aki@example.com']).toStrictEqual(['staff']);
    // The group (the key to the scanner) comes last.
    expect(fake.calls.slice(-2)).toStrictEqual([
      'dynamodb put-item',
      'cognito-idp admin-add-user-to-group',
    ]);
  });

  it('running it again updates name + branches and keeps createdAt', async () => {
    const fake = fakeAws();
    await addStaff(REQUEST, fake.aws, NOW);
    const later = new Date('2026-12-20T09:00:00Z');
    const result = await addStaff(
      { ...REQUEST, displayName: 'Akiko', branchIds: ['br2'] },
      fake.aws,
      later,
    );

    expect(result.before).toStrictEqual({
      displayName: 'Aki',
      branchIds: ['br1', 'br2'],
    });
    expect(fake.profile()).toMatchObject({
      displayName: 'Akiko',
      branchIds: ['br2'],
      createdAt: '2026-12-14T18:00:00.000Z',
      updatedAt: '2026-12-20T09:00:00.000Z',
    });
  });

  it('replaces a broken old profile (and says it is new)', async () => {
    const fake = fakeAws({
      items: [
        branch('br1', 'Branch 1', true),
        { PK: `STAFF#${USER}`, SK: 'PROFILE', displayName: 7 },
      ],
    });
    const result = await addStaff(
      { ...REQUEST, branchIds: ['br1'] },
      fake.aws,
      NOW,
    );
    expect(result.before).toBeUndefined();
    expect(parseStaffProfile(fake.profile()!)).toStrictEqual({
      displayName: 'Aki',
      branchIds: ['br1'],
    });
  });

  // Each refusal: the message, and NOTHING changed (no profile, no group).
  it.each<
    [string, Parameters<typeof fakeAws>[0], Partial<AddStaffRequest>, string]
  >([
    [
      'an unknown branch',
      {},
      { branchIds: ['br1', 'br3'] },
      "Branch br3 doesn't exist on dev.",
    ],
    [
      'a closed branch',
      {},
      { branchIds: ['br9'] },
      'Branch 9 (br9) is closed.',
    ],
    [
      'an email without an account',
      {},
      { email: 'new@example.com' },
      'No account for this email on dev. Ask them to sign up',
    ],
    [
      'an unconfirmed account',
      {
        users: {
          'aki@example.com': {
            UserStatus: 'UNCONFIRMED',
            Enabled: true,
            userId: USER,
          },
        },
      },
      {},
      "This account isn't confirmed yet (UNCONFIRMED)",
    ],
    [
      'a disabled account',
      {
        users: {
          'aki@example.com': {
            UserStatus: 'CONFIRMED',
            Enabled: false,
            userId: USER,
          },
        },
      },
      {},
      'This account is disabled',
    ],
    [
      'an account without a userId',
      {
        users: {
          'aki@example.com': { UserStatus: 'CONFIRMED', Enabled: true },
        },
      },
      {},
      'This account has no userId yet',
    ],
    [
      'a stack with 2 user pools',
      { pools: 2 },
      {},
      'should have 1 user pool and 1 App table (found 2 and 1)',
    ],
  ])('refuses %s', async (_, options, change, message) => {
    const fake = fakeAws(options);
    const run = addStaff({ ...REQUEST, ...change }, fake.aws, NOW);
    await expect(run).rejects.toThrow(AddStaffError);
    await expect(run).rejects.toThrow(message);
    expect(fake.calls).not.toContain('dynamodb put-item');
    expect(fake.calls).not.toContain('cognito-idp admin-add-user-to-group');
  });

  it('passes other AWS errors on unchanged (e.g. an expired login)', async () => {
    const aws: Aws = async () => {
      throw new Error('ExpiredTokenException: the security token has expired');
    };
    const run = addStaff(REQUEST, aws, NOW);
    await expect(run).rejects.toThrow('ExpiredTokenException');
    await expect(run).rejects.not.toBeInstanceOf(AddStaffError);
  });
});

describe('describeAddStaff', () => {
  it('a new staff member: name, id, branch names; no email', async () => {
    const fake = fakeAws();
    const lines = describeAddStaff(
      REQUEST,
      await addStaff(REQUEST, fake.aws, NOW),
    );
    expect(lines).toStrictEqual([
      `Added staff member on dev: Aki, userId ${USER}`,
      'Branches: Branch 1 (br1), Branch 2 (br2)',
      'In the "staff" group. They must sign in again (a new token) to use staff mode.',
    ]);
    expect(lines.join('\n')).not.toContain('@');
  });

  it('an update also shows the old values', async () => {
    const fake = fakeAws();
    await addStaff(REQUEST, fake.aws, NOW);
    const again = { ...REQUEST, branchIds: ['br1'] };
    const lines = describeAddStaff(again, await addStaff(again, fake.aws, NOW));
    expect(lines[0]).toBe(`Updated staff member on dev: Aki, userId ${USER}`);
    expect(lines[2]).toBe('Before:   Aki, br1, br2');
  });
});
