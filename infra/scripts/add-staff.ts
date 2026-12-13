// Add a staff member (M8.1), for the owner / manager on the laptop.
// Usage (from the repo root):
//   npm run add-staff -w @ramen/infra -- <stage> <email> <first name> <branch ids...>
// Example:
//   npm run add-staff -w @ramen/infra -- dev 'aki@example.com' Aki br1 br2
// The person signs up in the app first. Running it again for the same email
// updates the first name and branches. Uses your AWS login
// (aws login --profile ramen-admin). The steps are in staff-admin.ts.
// Exit code: 0 = done, 1 = a problem (nothing or only the profile changed), 2 = wrong usage.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { REGION } from '../lib/config';
import type { Aws } from './privacy-checks';
import {
  addStaff,
  AddStaffError,
  describeAddStaff,
  parseAddStaffArgs,
  USAGE,
  type AddStaffRequest,
} from './staff-admin';

const run = promisify(execFile);

const request = parseAddStaffArgs(process.argv.slice(2));
if ('error' in request) {
  console.error(request.error);
  console.error(USAGE);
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

async function main(checked: AddStaffRequest): Promise<void> {
  const result = await addStaff(checked, aws);
  for (const line of describeAddStaff(checked, result)) console.log(line);
}

// After the `if` above, TypeScript knows `request` is an AddStaffRequest
// (process.exit never returns), so it can be passed to main.
main(request).catch((error: unknown) => {
  if (error instanceof AddStaffError) {
    console.error(`Not done: ${error.message}`);
  } else {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Could not finish: ${message}`);
    console.error(
      'Is your AWS login still valid? Try: aws login --profile ramen-admin',
    );
  }
  process.exit(1);
});
