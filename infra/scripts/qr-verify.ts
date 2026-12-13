// QR check (M7.4): is this QR token valid for this stage right now?
// Usage (from the repo root): npm run qr-verify -w @ramen/infra -- <stage> <token>
// Example: npm run qr-verify -w @ramen/infra -- dev $qr.token
// Uses the AWS CLI with your laptop login (aws login --profile ramen-admin).
// Read-only. Exit code 0 = VALID, 1 = REFUSED or an error, 2 = wrong usage.
// The checking itself is in qr-verifier.ts.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { REGION, STAGES, type Stage } from '../lib/config';
import { checkQrToken, describeCheck } from './qr-verifier';
import type { Aws } from './privacy-checks';

const run = promisify(execFile);

const [stage, token] = process.argv.slice(2);
if (!STAGES.includes(stage as Stage) || !token) {
  console.error(
    `Usage: qr-verify <stage> <token>   (stage: ${STAGES.join(', ')})`,
  );
  process.exit(2);
}

// Same as privacy-check.ts: aws.exe without a shell, JSON answers.
const aws: Aws = async (args) => {
  const { stdout } = await run('aws', [
    ...args,
    '--region',
    REGION,
    '--output',
    'json',
  ]);
  return stdout.trim() === '' ? {} : JSON.parse(stdout);
};

async function main(): Promise<void> {
  const check = await checkQrToken(stage as Stage, token, aws);
  console.log(`QR check with the RamenApp-${stage} key (read-only)`);
  console.log(describeCheck(check));
  if (!check.ok) process.exit(1);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Could not check: ${message}`);
  console.error(
    'Is your AWS login still valid? Try: aws login --profile ramen-admin',
  );
  process.exit(1);
});
