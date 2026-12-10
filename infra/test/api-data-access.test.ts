import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES, Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

function templateFor(stage: Stage): Template {
  const stack = new RamenAppStack(new App(), `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  return Template.fromStack(stack);
}

interface Statement {
  Action: string | string[];
  Resource: unknown;
}
interface PolicyProps {
  Roles: unknown[];
  PolicyDocument: { Statement: Statement[] };
}

/** Every DynamoDB statement in the stack, with the role(s) it belongs to. */
function dynamoStatements(template: Template) {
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
    }));
  });
}

// M4.4: the API reads the RamenApp table, and nothing more.
// M10 changes this test on purpose when the staff API starts writing.
describe.each(STAGES)('API data access (%s)', (stage) => {
  const template = templateFor(stage);
  const statements = dynamoStatements(template);

  it('gives exactly the member and staff functions DynamoDB access', () => {
    expect(statements).toHaveLength(2);
    expect(statements.map((s) => s.roles).join(' ')).toMatch(
      /MemberApiFnServiceRole.*StaffApiFnServiceRole|StaffApiFnServiceRole.*MemberApiFnServiceRole/,
    );
    // The health check and the Cognito trigger get none.
    for (const s of statements) {
      expect(s.roles).not.toContain('HealthFn');
      expect(s.roles).not.toContain('PreTokenFn');
    }
  });

  it('allows only GetItem and Query (no Scan, no writes)', () => {
    for (const s of statements) {
      expect(s.actions).toStrictEqual(['dynamodb:GetItem', 'dynamodb:Query']);
    }
  });

  it('only on the RamenApp table (not the log table, not "*")', () => {
    for (const s of statements) {
      expect(s.resource).toContain('DataAppTable');
      expect(s.resource).not.toContain('LogTable');
      expect(s.resource).not.toContain('"*"');
    }
  });

  it('tells both API functions the table name in APP_TABLE', () => {
    const functions = template.findResources('AWS::Lambda::Function');
    const withTable = Object.entries(functions).filter(([, fn]) =>
      JSON.stringify(fn.Properties.Environment ?? {}).includes('APP_TABLE'),
    );
    expect(withTable.map(([id]) => id).sort()).toStrictEqual([
      expect.stringContaining('MemberApiFn'),
      expect.stringContaining('StaffApiFn'),
    ]);
    for (const [, fn] of withTable) {
      expect(
        JSON.stringify(fn.Properties.Environment.Variables.APP_TABLE),
      ).toContain('DataAppTable');
    }
  });
});
