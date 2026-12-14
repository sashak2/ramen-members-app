import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { dynamoStatements, SEED_FUNCTION_ID, templateFor } from './helpers';

// M4.4: the API reads the RamenApp table, and nothing more.
// M9.2 (changed on purpose): the staff function may also PutItem, but only
// QR#… items (the scan's single-use guard). The member API stays read-only.
// M10 changes this test again when the stamp transaction arrives.
describe.each(STAGES)('API data access (%s)', (stage) => {
  const template = templateFor(stage);
  const statements = dynamoStatements(template).filter(
    // The seed function (M4.5) is checked in seed.test.ts.
    (s) => !s.roles.includes(SEED_FUNCTION_ID),
  );
  const member = statements.filter((s) =>
    s.roles.includes('MemberApiFnServiceRole'),
  );
  const staff = statements.filter((s) =>
    s.roles.includes('StaffApiFnServiceRole'),
  );

  it('gives DynamoDB access to the member and staff functions only', () => {
    // Every statement belongs to exactly one of the two functions.
    expect(member.length + staff.length).toBe(statements.length);
    for (const s of statements) {
      // The health check and the Cognito trigger get none.
      expect(s.roles).not.toContain('HealthFn');
      expect(s.roles).not.toContain('PreTokenFn');
    }
  });

  it('the member function may only read: GetItem and Query (no Scan, no writes)', () => {
    expect(member).toHaveLength(1);
    expect(member[0].actions).toStrictEqual([
      'dynamodb:GetItem',
      'dynamodb:Query',
    ]);
    expect(member[0].condition).toBeUndefined();
  });

  it('the staff function reads like the member function', () => {
    const reads = staff.filter((s) => s.actions.includes('dynamodb:GetItem'));
    expect(reads).toHaveLength(1);
    expect(reads[0].actions).toStrictEqual([
      'dynamodb:GetItem',
      'dynamodb:Query',
    ]);
    expect(reads[0].condition).toBeUndefined();
  });

  it('the staff function may PutItem ONLY items whose key starts with QR# (M9.2)', () => {
    const writes = staff.filter((s) =>
      s.actions.some((a) => a !== 'dynamodb:GetItem' && a !== 'dynamodb:Query'),
    );
    expect(writes).toHaveLength(1);
    // Only PutItem: no UpdateItem, DeleteItem, BatchWriteItem or transactions yet.
    expect(writes[0].actions).toStrictEqual(['dynamodb:PutItem']);
    expect(writes[0].condition).toStrictEqual({
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['QR#*'] },
    });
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
