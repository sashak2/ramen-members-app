// Privacy check (step 18): checks the privacy plan on a DEPLOYED stack.
// Usage (from the repo root): npm run privacy-check -w @ramen/infra -- <stage>
// Example: npm run privacy-check -w @ramen/infra -- prod
// It uses the AWS CLI with your laptop login (aws login --profile ramen-admin)
// and only reads. The checks themselves are in privacy-checks.ts.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { REGION, STAGES, Stage } from '../lib/config';
import { Aws, checkStack } from './privacy-checks';

// promisify turns execFile (which calls back when done) into a function we can "await".
const run = promisify(execFile);

const stage = process.argv[2];
// "as Stage" tells TypeScript to treat the text as a Stage for this test only.
if (!STAGES.includes(stage as Stage)) {
  console.error(
    `Usage: privacy-check <stage>   (one of: ${STAGES.join(', ')})`,
  );
  process.exit(2);
}

// Runs "aws <args> --region ca-central-1 --output json" and parses the answer.
// execFile starts aws.exe directly (no shell), so "$default" stays as it is.
const aws: Aws = async (args) => {
  const { stdout } = await run(
    'aws',
    [...args, '--region', REGION, '--output', 'json'],
    { maxBuffer: 64 * 1024 * 1024 }, // allow big answers (many log lines)
  );
  return stdout.trim() === '' ? {} : JSON.parse(stdout);
};

async function main(): Promise<void> {
  console.log(`Privacy check for RamenApp-${stage} (read-only)\n`);
  const results = await checkStack(stage as Stage, aws);
  for (const result of results) {
    const detail = result.detail ? `  (${result.detail})` : '';
    console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `\n${results.length - failed} passed, ${failed} failed for RamenApp-${stage}`,
  );
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  // An AWS CLI error (for example an expired login) ends up here.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Could not finish the check: ${message}`);
  console.error(
    'Is your AWS login still valid? Try: aws login --profile ramen-admin',
  );
  process.exit(1);
});
