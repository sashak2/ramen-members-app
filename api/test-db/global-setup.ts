// Runs once before the DynamoDB Local tests (vitest.db.config.mts).
// It waits up to 30 seconds for DynamoDB Local to answer: in CI the Docker
// container may still be starting when the step begins. If it never answers,
// the run stops with ONE clear message instead of a failure in every test.

import { ListTablesCommand } from '@aws-sdk/client-dynamodb';
import { localClient, localEndpoint } from './local-dynamo';

const WAIT_MS = 30_000;
const STEP_MS = 1_000;

export default async function setup(): Promise<void> {
  const endpoint = localEndpoint();
  const client = localClient();
  const giveUpAt = Date.now() + WAIT_MS;
  let lastError: unknown;
  try {
    while (Date.now() < giveUpAt) {
      try {
        await client.send(new ListTablesCommand({ Limit: 1 }));
        return; // it answered: run the tests
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, STEP_MS));
      }
    }
  } finally {
    client.destroy(); // close its connections so Vitest can exit
  }
  throw new Error(
    `DynamoDB Local isn't answering at ${endpoint}. Start it first ` +
      '(README: "Testing with DynamoDB Local").',
    { cause: lastError },
  );
}
