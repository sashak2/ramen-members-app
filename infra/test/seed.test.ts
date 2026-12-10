import { describe, expect, it } from 'vitest';
import { branchKey, CONFIG_KEY, type Key } from '../../api/src/lib/keys';
import { SEED_BRANCHES, SEED_CONFIG } from '../../api/src/lib/seed-data';
import { STAGES } from '../lib/config';
import { fillMissingFields, toAttributeValue } from '../lib/seed';
import { dynamoStatements, SEED_FUNCTION_ID, templateFor } from './helpers';

describe('toAttributeValue', () => {
  it.each([
    ['text', 'br1', { S: 'br1' }],
    ['a number (sent as text)', 5, { N: '5' }],
    ['true', true, { BOOL: true }],
    ['false', false, { BOOL: false }],
  ])('%s', (_name, value, expected) => {
    expect(toAttributeValue(value)).toStrictEqual(expected);
  });
});

describe('fillMissingFields', () => {
  const request = fillMissingFields(
    'T',
    { PK: 'BRANCH#br1', SK: 'PROFILE' },
    { name: 'Branch 1', active: true },
  );

  it('builds an UpdateItem request for the key', () => {
    expect(request.TableName).toBe('T');
    expect(request.Key).toStrictEqual({
      PK: { S: 'BRANCH#br1' },
      SK: { S: 'PROFILE' },
    });
  });

  it('sets each field only if it does not exist yet (never overwrites)', () => {
    expect(request.UpdateExpression).toBe(
      'SET #f0 = if_not_exists(#f0, :v0), #f1 = if_not_exists(#f1, :v1)',
    );
  });

  it('uses placeholders for names ("name" is a reserved word in DynamoDB)', () => {
    expect(request.ExpressionAttributeNames).toStrictEqual({
      '#f0': 'name',
      '#f1': 'active',
    });
    expect(request.ExpressionAttributeValues).toStrictEqual({
      ':v0': { S: 'Branch 1' },
      ':v1': { BOOL: true },
    });
  });
});

describe.each(STAGES)('seed in the stack (%s)', (stage) => {
  const template = templateFor(stage);
  const seeds = Object.entries(template.findResources('Custom::AWS'));

  // The Create / Update settings are one JSON text with the table name
  // inserted by CloudFormation; joining the parts gives readable text.
  const text = (value: unknown) => JSON.stringify(value).replace(/\\"/g, '"');

  it('seeds CONFIG and every branch (3 items)', () => {
    expect(seeds).toHaveLength(1 + SEED_BRANCHES.length);
    const all = seeds.map(([, r]) => text(r.Properties.Create)).join(' ');
    expect(all).toContain('"PK":{"S":"CONFIG"},"SK":{"S":"RULES"}');
    for (const branch of SEED_BRANCHES) {
      expect(all).toContain(`"PK":{"S":"BRANCH#${branch.branchId}"}`);
    }
  });

  it('runs the same fill-in call on create and on update, and nothing on delete', () => {
    for (const [, resource] of seeds) {
      const create = text(resource.Properties.Create);
      expect(create).toContain('"action":"UpdateItem"');
      expect(create).toContain('if_not_exists');
      expect(create).not.toMatch(/PutItem|DeleteItem/);
      expect(resource.Properties.Update).toStrictEqual(
        resource.Properties.Create,
      );
      expect(resource.Properties.Delete).toBeUndefined();
    }
  });

  // Reads back the UpdateItem request inside a seed resource. The table
  // name is a CloudFormation reference, so it becomes the text "TABLE".
  function requestOf(idStart: string) {
    const [, resource] = seeds.find(([id]) => id.startsWith(idStart)) ?? [];
    const parts = resource?.Properties.Create['Fn::Join'][1] as unknown[];
    const json = parts
      .map((part) => (typeof part === 'string' ? part : 'TABLE'))
      .join('');
    return JSON.parse(json).parameters as ReturnType<typeof fillMissingFields>;
  }

  // Compares with a request built from the seed data, so every field and
  // its exact value count (incl. resetWarningDays and the "type" label).
  // An explicit row type: TypeScript can't work out a mixed table by itself.
  type Row = [
    idStart: string,
    key: Key,
    fields: Parameters<typeof fillMissingFields>[2],
  ];
  const rows: Row[] = [
    ['SeedConfig', CONFIG_KEY, { type: 'CONFIG', ...SEED_CONFIG }],
    ...SEED_BRANCHES.map((b): Row => [
      `SeedBranch${b.branchId}`,
      branchKey(b.branchId),
      { type: 'BRANCH', ...b },
    ]),
  ];

  it.each(rows)(
    '%s writes every seed field with its exact value',
    (idStart, key, fields) => {
      expect(requestOf(idStart)).toStrictEqual(
        fillMissingFields('TABLE', key, fields),
      );
    },
  );

  it('lets the seed function only UpdateItem, only on the RamenApp table', () => {
    const statements = dynamoStatements(template).filter((s) =>
      s.roles.includes(SEED_FUNCTION_ID),
    );
    expect(statements.length).toBeGreaterThan(0);
    for (const s of statements) {
      expect(s.actions).toStrictEqual(['dynamodb:UpdateItem']);
      expect(s.resource).toContain('DataAppTable');
      expect(s.resource).not.toContain('LogTable');
    }
  });

  it('runs on Node.js 24 with its own 30-day log group (privacy plan)', () => {
    const fn = template.findResources('AWS::Lambda::Function')[
      Object.keys(template.findResources('AWS::Lambda::Function')).find((id) =>
        id.startsWith(SEED_FUNCTION_ID),
      ) ?? ''
    ];
    expect(fn.Properties.Runtime).toBe('nodejs24.x');
    expect(JSON.stringify(fn.Properties.LoggingConfig)).toContain('SeedLogs');
  });
});
