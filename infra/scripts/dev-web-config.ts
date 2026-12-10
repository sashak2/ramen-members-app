// Laptop helper (M5.1): lets "npm run dev -w @ramen/web" talk to the DEV stack.
// Usage (from the repo root): npm run dev-web-config -w @ramen/infra
// It finds RamenApp-dev's web address (AWS CLI, read-only), downloads the
// deployed /config.json, checks it, and saves it as web/config.local.json
// (git-ignored). The Vite dev server then serves that file as /config.json.
// Dev only: the prod API doesn't allow http://localhost:5173 (CORS).
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { loadWebAppConfig } from '../../web/src/config';
import { REGION } from '../lib/config';

const run = promisify(execFile);
const STACK = 'RamenApp-dev';
const TARGET = path.join(__dirname, '../../web/config.local.json');

// The part of "aws cloudformation describe-stacks" that we read.
interface DescribeStacks {
  Stacks: { Outputs?: { OutputKey: string; OutputValue: string }[] }[];
}

async function main(): Promise<void> {
  const { stdout } = await run('aws', [
    'cloudformation',
    'describe-stacks',
    '--stack-name',
    STACK,
    '--region',
    REGION,
    '--output',
    'json',
  ]);
  const outputs = (JSON.parse(stdout) as DescribeStacks).Stacks[0]?.Outputs;
  const webUrl = outputs?.find((o) => o.OutputKey === 'WebUrl')?.OutputValue;
  if (!webUrl) {
    throw new Error(`${STACK} has no WebUrl output`);
  }

  // The app's own loader (same checks: HTTP status, JSON, every field).
  // It asks for "/config.json"; this small function adds the dev web address.
  const config = await loadWebAppConfig((input, init) =>
    fetch(`${webUrl}${String(input)}`, {
      ...init,
      signal: AbortSignal.timeout(10_000),
    }),
  );
  if (config.stage !== 'dev') {
    throw new Error(`expected a dev config, got stage "${config.stage}"`);
  }

  // 2 spaces + a newline at the end, so the file looks like Prettier's style.
  await writeFile(TARGET, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  console.log(`Saved ${TARGET}`);
  console.log(`Dev API: ${config.apiUrl}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Could not save the dev config: ${message}`);
  console.error(
    'Is your AWS login still valid? Try: aws login --profile ramen-admin',
  );
  process.exit(1);
});
