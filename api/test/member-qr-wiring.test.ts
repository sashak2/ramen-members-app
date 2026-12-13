// The REAL member handler for GET /me/qr, with the AWS clients replaced by
// fakes (vi.mock). This checks the wiring the route tests can't see: the ARN
// comes from QR_KEY_SECRET_ARN, the secret is read once and then reused.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyQrToken, qrKeyFromSecret } from '../src/lib/qr-token';
import { SEED_CONFIG } from '../src/lib/seed-data';
// member.ts reads APP_TABLE and QR_KEY_SECRET_ARN only when a request needs
// them, so it can be imported before beforeAll sets them.
import { handler } from '../src/member';
import { bodyOf, fakeEvent, MEMBER_ID, memberClaims } from './lib/fake-event';

const ARN =
  'arn:aws:secretsmanager:ca-central-1:111111111111:secret:QrKey-AbCdEf';
const SECRET = 'wiring-test-key-0123456789abcdefghijklmnopqrstuvwxyz0123456789';

// vi.hoisted: these exist before the vi.mock factories below run (Vitest
// moves vi.mock calls to the top of the file, above the imports).
const fakes = vi.hoisted(() => ({
  secretCalls: [] as unknown[],
  dbCalls: [] as unknown[],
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

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: () => ({
      async send(command: { input: unknown }) {
        fakes.dbCalls.push(command.input);
        return { Item: { PK: 'CONFIG', SK: 'RULES', ...SEED_CONFIG } };
      },
    }),
  },
  GetCommand: class {
    constructor(public input: unknown) {}
  },
  QueryCommand: class {
    constructor(public input: unknown) {}
  },
}));

describe('real GET /me/qr handler (fake AWS)', () => {
  beforeAll(() => {
    process.env.APP_TABLE = 'test-app-table';
    process.env.QR_KEY_SECRET_ARN = ARN;
  });
  afterAll(() => {
    delete process.env.APP_TABLE;
    delete process.env.QR_KEY_SECRET_ARN;
  });

  it('signs with the key from the secret, and reads the secret only once', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const first = await handler(fakeEvent('GET /me/qr', memberClaims()));
    const second = await handler(fakeEvent('GET /me/qr', memberClaims()));
    log.mockRestore();

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(fakes.secretCalls).toStrictEqual([{ SecretId: ARN }]);
    expect(fakes.dbCalls).toHaveLength(2); // CONFIG is read every time

    const { token } = bodyOf(second) as { token: string };
    expect(
      verifyQrToken(token, qrKeyFromSecret(SECRET), new Date()),
    ).toMatchObject({ ok: true, memberId: MEMBER_ID });
  });
});
