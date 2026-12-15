// The REAL staff handler for POST /staff/scan, with the AWS clients replaced
// by fakes (vi.mock). This checks the wiring the route tests can't see: the
// key comes from the secret in QR_KEY_SECRET_ARN (read once), the guard is a
// conditional PutCommand on APP_TABLE, and a 2nd scan of the same code is
// refused because DynamoDB says the guard exists.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createQrToken, qrKeyFromSecret } from '../src/lib/qr-token';
import { SEED_CONFIG } from '../src/lib/seed-data';
// staff.ts reads its settings only when a request needs them, so it can be
// imported before beforeAll sets them.
import { handler } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';

const ARN =
  'arn:aws:secretsmanager:ca-central-1:111111111111:secret:QrKey-AbCdEf';
const SECRET = 'wiring-test-key-0123456789abcdefghijklmnopqrstuvwxyz0123456789';

const fakes = vi.hoisted(() => ({
  secretCalls: [] as unknown[],
  puts: [] as {
    TableName: string;
    Item: Record<string, unknown>;
    ConditionExpression: string;
  }[],
  gets: [] as { TableName: string; Key: { PK: string; SK: string } }[],
}));

vi.mock('@aws-sdk/client-secrets-manager', () => ({
  SecretsManagerClient: class {
    async send(command: { input: unknown }) {
      fakes.secretCalls.push(command.input);
      return { SecretString: SECRET };
    }
  },
  GetSecretValueCommand: class {
    constructor(public input: unknown) {}
  },
}));

vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));

// A tiny fake table: answers GetItem by key, Query with no items, and does
// the conditional Put like DynamoDB (fails if the key exists).
vi.mock('@aws-sdk/lib-dynamodb', () => {
  class Command {
    constructor(public input: Record<string, unknown>) {}
  }
  class GetCommand extends Command {}
  class QueryCommand extends Command {}
  class PutCommand extends Command {}
  const items: Record<string, Record<string, unknown>> = {
    'CONFIG|RULES': { PK: 'CONFIG', SK: 'RULES', ...SEED_CONFIG },
    'BRANCH#br1|PROFILE': {
      PK: 'BRANCH#br1',
      SK: 'PROFILE',
      branchId: 'br1',
      name: 'Branch 1',
      timeZone: 'America/Vancouver',
      active: true,
    },
    [`STAFF#01JF0000000000000000000002|PROFILE`]: {
      displayName: 'Aki',
      branchIds: ['br1'],
    },
  };
  return {
    DynamoDBDocumentClient: {
      from: () => ({
        async send(command: Command) {
          const input = command.input as never;
          if (command instanceof GetCommand) {
            const { Key } = input as { Key: { PK: string; SK: string } };
            fakes.gets.push(input);
            return { Item: items[`${Key.PK}|${Key.SK}`] };
          }
          if (command instanceof PutCommand) {
            const { Item } = input as { Item: { PK: string; SK: string } };
            fakes.puts.push(input);
            const k = `${Item.PK}|${Item.SK}`;
            if (items[k]) {
              throw Object.assign(new Error('The conditional request failed'), {
                name: 'ConditionalCheckFailedException',
              });
            }
            items[k] = Item;
            return {};
          }
          return { Items: [] }; // Query: no card yet
        },
      }),
    },
    GetCommand,
    QueryCommand,
    PutCommand,
  };
});

describe('real POST /staff/scan handler (fake AWS)', () => {
  beforeAll(() => {
    process.env.APP_TABLE = 'test-app-table';
    process.env.QR_KEY_SECRET_ARN = ARN;
  });
  afterAll(() => {
    delete process.env.APP_TABLE;
    delete process.env.QR_KEY_SECRET_ARN;
  });

  it('checks with the key from the secret, writes a conditional guard, refuses a 2nd scan', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { token, expiresAt } = createQrToken(
      MEMBER_ID,
      qrKeyFromSecret(SECRET),
      new Date(),
      60,
    );
    const request = JSON.stringify({ token, branchId: 'br1' });
    const first = await handler(
      fakeEvent('POST /staff/scan', staffClaims(), request),
    );
    const second = await handler(
      fakeEvent('POST /staff/scan', staffClaims(), request),
    );
    log.mockRestore();

    expect(first.statusCode).toBe(200);
    expect(bodyOf(first)).toMatchObject({ stamps: 0, label: '1st card' });
    expect(second.statusCode).toBe(409);

    // The secret was read once, by its ARN.
    expect(fakes.secretCalls).toStrictEqual([{ SecretId: ARN }]);
    // Two Puts (one per scan), each only-if-new, on the App table.
    expect(fakes.puts).toHaveLength(2);
    expect(fakes.puts[0]).toStrictEqual({
      TableName: 'test-app-table',
      ConditionExpression: 'attribute_not_exists(PK)',
      Item: {
        PK: `QR#${token.split('.')[3]}`,
        SK: 'QR',
        type: 'QR',
        memberId: MEMBER_ID,
        scannedBy: STAFF_ID,
        branchId: 'br1',
        scannedAt: expect.any(String),
        expiresAt: expect.any(Number),
      },
    });
    // M10.3 (changed on purpose): the guard lives 15 minutes after the scan
    // (rounded up) plus a minute, so it outlives the code.
    const item = fakes.puts[0].Item as { scannedAt: string; expiresAt: number };
    expect(item.expiresAt).toBe(
      Math.ceil(Date.parse(item.scannedAt) / 1000) + 900 + 60,
    );
    expect(item.expiresAt * 1000).toBeGreaterThan(expiresAt.getTime());
  });
});
