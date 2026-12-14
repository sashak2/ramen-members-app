// Shared helpers for the infra tests (not a test file itself).
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

/** Builds the app stack for a stage in memory (no AWS needed). */
export function templateFor(stage: Stage): Template {
  const stack = new RamenAppStack(new App(), `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  return Template.fromStack(stack);
}

/**
 * The fixed id CDK gives the ONE Lambda function behind every
 * AwsCustomResource in a stack (the seed's "singleton").
 */
export const SEED_FUNCTION_ID = 'AWS679f53fac002430cb0da5b7982bd2287';

interface Statement {
  Action: string | string[];
  Resource: unknown;
  Condition?: unknown;
}
interface PolicyProps {
  Roles: unknown[];
  PolicyDocument: { Statement: Statement[] };
}

/** Every DynamoDB statement in the stack, with the role(s) it belongs to. */
export function dynamoStatements(template: Template) {
  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  return policies.flatMap((policy) => {
    const props = policy.Properties as PolicyProps;
    return props.PolicyDocument.Statement.filter((statement) =>
      [statement.Action]
        .flat()
        .some((action) => action.startsWith('dynamodb:')),
    ).map((statement) => ({
      roles: JSON.stringify(props.Roles),
      actions: [statement.Action].flat().sort(),
      resource: JSON.stringify(statement.Resource),
      // The IAM condition, if any (M9.2: PutItem only on QR#… keys).
      condition: statement.Condition,
    }));
  });
}
