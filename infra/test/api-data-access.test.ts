import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { dynamoStatements, SEED_FUNCTION_ID, templateFor } from './helpers';

// M4.4: the API reads the RamenApp table, and nothing more.
// M10 changes this test on purpose when the staff API starts writing.
describe.each(STAGES)('API data access (%s)', (stage) => {
  const template = templateFor(stage);
  const statements = dynamoStatements(template).filter(
    // The seed function (M4.5) is checked in seed.test.ts.
    (s) => !s.roles.includes(SEED_FUNCTION_ID),
  );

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
