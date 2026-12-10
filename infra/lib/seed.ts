import { RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { branchKey, CONFIG_KEY, type Key } from '../../api/src/lib/keys';
import { SEED_BRANCHES, SEED_CONFIG } from '../../api/src/lib/seed-data';

/** A value we seed: text, a number or true / false. */
type SeedValue = string | number | boolean;

/**
 * DynamoDB's own format for a value: { S: 'text' }, { N: '5' } (numbers are
 * sent as text), { BOOL: true }. The custom resource calls DynamoDB directly,
 * so it needs this format (the API's "Document" client does it for us).
 */
export function toAttributeValue(value: SeedValue) {
  if (typeof value === 'string') return { S: value };
  if (typeof value === 'number') return { N: String(value) };
  return { BOOL: value };
}

/**
 * Builds a DynamoDB UpdateItem request that fills in MISSING fields only:
 *   SET #f0 = if_not_exists(#f0, :v0), #f1 = if_not_exists(#f1, :v1), …
 * if_not_exists keeps the value already in the table and only uses ours when
 * the field doesn't exist yet. So:
 *   - first deploy: the item is created with every field;
 *   - the shop changes toppingAt to 6 in the table: the next deploy keeps 6;
 *   - we add a new field here later: the next deploy adds just that field.
 * "#f0" / ":v0" are placeholders, because some names (like "name") are
 * reserved words in DynamoDB expressions.
 */
export function fillMissingFields(
  tableName: string,
  key: Key,
  fields: Record<string, SeedValue>,
) {
  const names: Record<string, string> = {};
  const values: Record<string, ReturnType<typeof toAttributeValue>> = {};
  const parts: string[] = [];

  Object.entries(fields).forEach(([field, value], i) => {
    names[`#f${i}`] = field;
    values[`:v${i}`] = toAttributeValue(value);
    parts.push(`#f${i} = if_not_exists(#f${i}, :v${i})`);
  });

  return {
    TableName: tableName,
    // The key fields use the same format as the values.
    Key: { PK: { S: key.PK }, SK: { S: key.SK } },
    UpdateExpression: `SET ${parts.join(', ')}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
}

export interface SeedProps {
  appTable: dynamodb.ITable;
}

// Writes CONFIG / RULES and the branches into the RamenApp table during
// every deploy, in dev and prod, with no laptop step.
//
// How: an AwsCustomResource is a small Lambda function that CloudFormation
// runs during the deploy. It makes one AWS API call (here: UpdateItem) when
// the resource is created and again whenever its settings change. All seed
// resources share ONE function (CDK makes it a "singleton").
export class Seed extends Construct {
  constructor(scope: Construct, id: string, props: SeedProps) {
    super(scope, id);

    // Privacy plan: our own log group, kept 30 days (shared by the singleton).
    const logGroup = new logs.LogGroup(this, 'SeedLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Least privilege: only UpdateItem, only on this table.
    const policy = AwsCustomResourcePolicy.fromStatements([
      new iam.PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [props.appTable.tableArn],
      }),
    ]);

    const items: { id: string; key: Key; fields: Record<string, SeedValue> }[] =
      [
        {
          id: 'Config',
          key: CONFIG_KEY,
          fields: { type: 'CONFIG', ...SEED_CONFIG },
        },
        ...SEED_BRANCHES.map((branch) => ({
          id: `Branch-${branch.branchId}`,
          key: branchKey(branch.branchId),
          fields: { type: 'BRANCH', ...branch },
        })),
      ];

    for (const item of items) {
      const call = {
        service: 'DynamoDB',
        action: 'UpdateItem',
        parameters: fillMissingFields(
          props.appTable.tableName,
          item.key,
          item.fields,
        ),
        // A fixed id: CloudFormation sees the SAME resource on every deploy
        // and only runs the call again when the parameters change.
        physicalResourceId: PhysicalResourceId.of(`seed-${item.id}`),
      };
      new AwsCustomResource(this, item.id, {
        onCreate: call,
        onUpdate: call,
        // No onDelete: removing the seed never deletes shop data.
        policy,
        logGroup,
        installLatestAwsSdk: false, // use the SDK built into Lambda (no download)
      });
    }
  }
}
