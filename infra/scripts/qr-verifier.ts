// QR check (M7.4): checks one QR token against a DEPLOYED stack's real key,
// with the same verifyQrToken the staff scan will use (M9). For testing on
// dev, and at the prod checkpoint (a dev token must fail with prod's key).
//
// Read-only: it lists the stack's resources and reads the key's value. The
// key stays in this program's memory: it's never printed, saved or logged.
// The token itself isn't printed either, only the result.
import {
  qrKeyFromSecret,
  verifyQrToken,
  type QrCheck,
} from '../../api/src/lib/qr-token';
import type { Stage } from '../lib/config';
import type { Aws } from './privacy-checks';

interface StackResources {
  StackResourceSummaries: {
    ResourceType: string;
    PhysicalResourceId: string;
  }[];
}

/** The ARN of the stack's QR signing key (exactly one secret is expected). */
export async function findQrKeyArn(stage: Stage, aws: Aws): Promise<string> {
  const answer = (await aws([
    'cloudformation',
    'list-stack-resources',
    '--stack-name',
    `RamenApp-${stage}`,
  ])) as StackResources;
  const secrets = answer.StackResourceSummaries.filter(
    (r) => r.ResourceType === 'AWS::SecretsManager::Secret',
  );
  if (secrets.length !== 1) {
    throw new Error(
      `RamenApp-${stage} has ${secrets.length} secrets, expected 1 (is M7.2 deployed there?)`,
    );
  }
  return secrets[0].PhysicalResourceId;
}

/** Checks a token with the stage's real key. */
export async function checkQrToken(
  stage: Stage,
  token: string,
  aws: Aws,
  now: Date = new Date(),
): Promise<QrCheck> {
  const arn = await findQrKeyArn(stage, aws);
  // --query SecretString makes the CLI print only the text, as a JSON string.
  const secret = await aws([
    'secretsmanager',
    'get-secret-value',
    '--secret-id',
    arn,
    '--query',
    'SecretString',
  ]);
  if (typeof secret !== 'string') {
    throw new Error('The QR key secret has no text value');
  }
  return verifyQrToken(token, qrKeyFromSecret(secret), now);
}

/** One line for the screen: the result, never the token or the key. */
export function describeCheck(check: QrCheck, now: Date = new Date()): string {
  if (!check.ok) {
    const why = {
      MALFORMED: 'not one of our QR codes',
      BAD_SIGNATURE: 'changed, or signed with another key',
      EXPIRED: 'too old',
    }[check.reason];
    return `REFUSED  ${check.reason} (${why})`;
  }
  const seconds = Math.ceil((check.expiresAt.getTime() - now.getTime()) / 1000);
  return (
    `VALID    member ${check.memberId}, works for ${seconds} more s ` +
    `(until ${check.expiresAt.toISOString()})`
  );
}
