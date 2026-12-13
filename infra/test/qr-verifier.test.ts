import { describe, expect, it } from 'vitest';
import { createQrToken, qrKeyFromSecret } from '../../api/src/lib/qr-token';
import type { Aws } from '../scripts/privacy-checks';
import {
  checkQrToken,
  describeCheck,
  findQrKeyArn,
} from '../scripts/qr-verifier';

const DEV_SECRET = 'd'.repeat(64);
const PROD_SECRET = 'p'.repeat(64);
const MEMBER = '01JF0000000000000000000001';
const NOW = new Date('2026-12-13T10:00:00Z');
const ARN = (stage: string) =>
  `arn:aws:secretsmanager:ca-central-1:111111111111:secret:${stage}QrKey-AbCdEf`;

/** A fake AWS with one stack per stage, each with its own key. */
function fakeAws(secretsInStack = 1) {
  const calls: string[][] = [];
  const aws: Aws = async (args) => {
    calls.push(args);
    const key = `${args[0]} ${args[1]}`;
    if (key === 'cloudformation list-stack-resources') {
      const stage = args[3].replace('RamenApp-', '');
      return {
        StackResourceSummaries: [
          { ResourceType: 'AWS::Lambda::Function', PhysicalResourceId: 'fn' },
          ...Array.from({ length: secretsInStack }, () => ({
            ResourceType: 'AWS::SecretsManager::Secret',
            PhysicalResourceId: ARN(stage),
          })),
        ],
      };
    }
    if (key === 'secretsmanager get-secret-value') {
      return args[3] === ARN('dev') ? DEV_SECRET : PROD_SECRET;
    }
    throw new Error(`unexpected command: ${key}`);
  };
  return { aws, calls };
}

const devToken = createQrToken(
  MEMBER,
  qrKeyFromSecret(DEV_SECRET),
  NOW,
  60,
).token;

describe('checkQrToken', () => {
  it('a fresh dev token is VALID with the dev key', async () => {
    const { aws } = fakeAws();
    const check = await checkQrToken('dev', devToken, aws, NOW);
    expect(check).toMatchObject({ ok: true, memberId: MEMBER });
    expect(describeCheck(check, NOW)).toBe(
      `VALID    member ${MEMBER}, works for 60 more s (until 2026-12-13T10:01:00.000Z)`,
    );
  });

  it('rounds the seconds left up (59.5 s → 60)', async () => {
    const at = new Date(NOW.getTime() + 500);
    const check = await checkQrToken('dev', devToken, fakeAws().aws, at);
    expect(describeCheck(check, at)).toContain('works for 60 more s');
  });

  it('60 s later it is EXPIRED', async () => {
    const later = new Date(NOW.getTime() + 60_000);
    const check = await checkQrToken('dev', devToken, fakeAws().aws, later);
    expect(describeCheck(check)).toBe('REFUSED  EXPIRED (too old)');
  });

  it('one character changed: BAD_SIGNATURE', async () => {
    const changed = devToken.replace('.1797', '.1798');
    const check = await checkQrToken('dev', changed, fakeAws().aws, NOW);
    expect(describeCheck(check)).toBe(
      'REFUSED  BAD_SIGNATURE (changed, or signed with another key)',
    );
  });

  it('a dev token checked with the PROD key: BAD_SIGNATURE (wrong key)', async () => {
    const check = await checkQrToken('prod', devToken, fakeAws().aws, NOW);
    expect(check).toStrictEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('junk: MALFORMED', async () => {
    const check = await checkQrToken('dev', 'hello', fakeAws().aws, NOW);
    expect(describeCheck(check)).toBe(
      'REFUSED  MALFORMED (not one of our QR codes)',
    );
  });

  it('only reads: list-stack-resources, then get-secret-value of that ARN', async () => {
    const { aws, calls } = fakeAws();
    await checkQrToken('dev', devToken, aws, NOW);
    expect(calls).toStrictEqual([
      [
        'cloudformation',
        'list-stack-resources',
        '--stack-name',
        'RamenApp-dev',
      ],
      [
        'secretsmanager',
        'get-secret-value',
        '--secret-id',
        ARN('dev'),
        '--query',
        'SecretString',
      ],
    ]);
  });

  it('never shows the key or the token in its line', async () => {
    for (const at of [NOW, new Date(NOW.getTime() + 60_000)]) {
      const line = describeCheck(
        await checkQrToken('dev', devToken, fakeAws().aws, at),
        at,
      );
      expect(line).not.toContain(DEV_SECRET.slice(0, 10));
      expect(line).not.toContain('rq1.');
    }
  });
});

describe('findQrKeyArn', () => {
  it.each([0, 2])('refuses a stack with %i secrets', async (count) => {
    await expect(findQrKeyArn('dev', fakeAws(count).aws)).rejects.toThrow(
      `has ${count} secrets, expected 1`,
    );
  });

  it('refuses a secret without text', async () => {
    const aws: Aws = async (args) =>
      args[0] === 'cloudformation'
        ? {
            StackResourceSummaries: [
              {
                ResourceType: 'AWS::SecretsManager::Secret',
                PhysicalResourceId: ARN('dev'),
              },
            ],
          }
        : {};
    await expect(checkQrToken('dev', devToken, aws, NOW)).rejects.toThrow(
      'no text value',
    );
  });
});
