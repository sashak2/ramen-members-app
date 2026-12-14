// Helpers for the DynamoDB Local tests (M10.1). Not a test file itself.
//
// Each test file makes its OWN two tables with random names and deletes them
// at the end, so test files can run at the same time and never see each
// other's items.

import { randomUUID } from 'node:crypto';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/** Where DynamoDB Local listens. CI and the laptop both use port 8000. */
export function localEndpoint(env = process.env): string {
  const endpoint = env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
  // Safety: these tests create and delete tables. Only ever talk to a
  // DynamoDB on THIS computer, never to real AWS, even if someone sets the
  // variable to an AWS address by mistake.
  const host = new URL(endpoint).hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(
      `DYNAMODB_ENDPOINT must point at this computer (localhost or 127.0.0.1), not ${host}`,
    );
  }
  return endpoint;
}

/**
 * A DynamoDB client for DynamoDB Local. The keys are made up: DynamoDB Local
 * accepts any letters and digits (no real AWS login is used), and real AWS
 * would refuse them, which is one more safety net.
 */
export function localClient(): DynamoDBClient {
  return new DynamoDBClient({
    endpoint: localEndpoint(),
    region: 'ca-central-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
    // Fail fast in tests instead of retrying a broken request 3 times.
    maxAttempts: 1,
  });
}

/** The Document client the API code uses, pointed at DynamoDB Local. */
export function localDocumentClient(
  client = localClient(),
): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(client);
}

export interface TestTables {
  appTable: string;
  logTable: string;
}

/** The key settings both tables share, like infra/lib/data.ts. */
const KEYS = {
  AttributeDefinitions: [
    { AttributeName: 'PK', AttributeType: 'S' as const },
    { AttributeName: 'SK', AttributeType: 'S' as const },
  ],
  KeySchema: [
    { AttributeName: 'PK', KeyType: 'HASH' as const },
    { AttributeName: 'SK', KeyType: 'RANGE' as const },
  ],
  BillingMode: 'PAY_PER_REQUEST' as const,
};

/**
 * Creates a RamenApp and a RamenLog table with the same keys as the real ones
 * (infra/lib/data.ts: PK + SK as text; the log table also has GSI1).
 * TTL and backups are left out: DynamoDB Local doesn't delete expired items,
 * and the tests never need it to.
 */
export async function createTestTables(
  client: DynamoDBClient,
): Promise<TestTables> {
  const id = randomUUID().slice(0, 8);
  const tables = {
    appTable: `RamenApp-test-${id}`,
    logTable: `RamenLog-test-${id}`,
  };
  await client.send(
    new CreateTableCommand({ TableName: tables.appTable, ...KEYS }),
  );
  await client.send(
    new CreateTableCommand({
      TableName: tables.logTable,
      ...KEYS,
      AttributeDefinitions: [
        ...KEYS.AttributeDefinitions,
        { AttributeName: 'GSI1PK', AttributeType: 'S' },
        { AttributeName: 'GSI1SK', AttributeType: 'S' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'GSI1',
          KeySchema: [
            { AttributeName: 'GSI1PK', KeyType: 'HASH' },
            { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
    }),
  );
  return tables;
}

/** Deletes the tables a test file made (in afterAll). */
export async function deleteTestTables(
  client: DynamoDBClient,
  tables: TestTables,
): Promise<void> {
  for (const name of [tables.appTable, tables.logTable]) {
    await client.send(new DeleteTableCommand({ TableName: name }));
  }
}
