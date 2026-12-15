import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { dynamoStatements, SEED_FUNCTION_ID, templateFor } from './helpers';

// M4.4: the API reads the RamenApp table, and nothing more.
// M9.2 (changed on purpose): the staff function may also PutItem, but only
// QR#… items (the scan's single-use guard).
// M10.3 (changed on purpose): the stamp transaction. The staff function may
// write MEMBER#… items, check QR#… guards and add DAY#… log rows, but only
// INSIDE a transaction. The member API stays read-only.
const IN_TRANSACTION = {
  'dynamodb:EnclosingOperation': 'TransactWriteItems',
};
const keys = (prefix: string) => ({
  'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [prefix] },
});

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
  const onApp = (s: { resource: string }) =>
    s.resource.includes('DataAppTable');
  const onLog = (s: { resource: string }) =>
    s.resource.includes('DataLogTable');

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
    expect(onApp(member[0])).toBe(true);
  });

  it('the staff function has exactly these 5 statements', () => {
    // [actions, table, condition]. Anything added later must be added here.
    const summary = staff
      .map((s) => ({
        actions: s.actions,
        table: onApp(s) ? 'App' : onLog(s) ? 'Log' : s.resource,
        condition: s.condition,
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(summary).toStrictEqual(
      [
        // Reads, like the member function.
        {
          actions: ['dynamodb:GetItem', 'dynamodb:Query'],
          table: 'App',
          condition: undefined,
        },
        // The scan's guard (M9.2): QR#… only, on its own.
        {
          actions: ['dynamodb:PutItem'],
          table: 'App',
          condition: keys('QR#*'),
        },
        // The stamp (M10.3): member items, only in a transaction.
        {
          actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem'],
          table: 'App',
          condition: { StringEquals: IN_TRANSACTION, ...keys('MEMBER#*') },
        },
        // The scan session check inside the transaction.
        {
          actions: ['dynamodb:ConditionCheckItem'],
          table: 'App',
          condition: { StringEquals: IN_TRANSACTION, ...keys('QR#*') },
        },
        // The log: add rows only, only in a transaction.
        {
          actions: ['dynamodb:PutItem'],
          table: 'Log',
          condition: { StringEquals: IN_TRANSACTION, ...keys('DAY#*') },
        },
      ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
  });

  it('never allows deleting, Scan, batches or "*" (M10: no DeleteItem yet)', () => {
    for (const s of statements) {
      for (const action of [
        'dynamodb:DeleteItem',
        'dynamodb:Scan',
        'dynamodb:BatchWriteItem',
        'dynamodb:*',
      ]) {
        expect(s.actions).not.toContain(action);
      }
      expect(s.resource).not.toContain('"*"');
    }
  });

  it('the log table: never UpdateItem (rows can never be changed)', () => {
    for (const s of statements.filter(onLog)) {
      expect(s.actions).toStrictEqual(['dynamodb:PutItem']);
    }
  });

  it('tells both API functions the table name in APP_TABLE, only the staff function LOG_TABLE', () => {
    const functions = template.findResources('AWS::Lambda::Function');
    const withVariable = (name: string) =>
      Object.entries(functions)
        .filter(([, fn]) =>
          JSON.stringify(fn.Properties.Environment ?? {}).includes(name),
        )
        .map(([id]) => id)
        .sort();
    expect(withVariable('APP_TABLE')).toStrictEqual([
      expect.stringContaining('MemberApiFn'),
      expect.stringContaining('StaffApiFn'),
    ]);
    expect(withVariable('LOG_TABLE')).toStrictEqual([
      expect.stringContaining('StaffApiFn'),
    ]);
    for (const [id, fn] of Object.entries(functions)) {
      if (!id.includes('StaffApiFn')) continue;
      const vars = fn.Properties.Environment.Variables;
      expect(JSON.stringify(vars.APP_TABLE)).toContain('DataAppTable');
      expect(JSON.stringify(vars.LOG_TABLE)).toContain('DataLogTable');
    }
  });
});
