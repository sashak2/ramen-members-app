import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

// Build a stack in memory (no AWS needed) and return its template.
function templateFor(stage: Stage): Template {
  const app = new App();
  const stack = new RamenAppStack(app, `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  return Template.fromStack(stack);
}

describe('data tables', () => {
  it('creates exactly two tables', () => {
    templateFor('dev').resourceCountIs('AWS::DynamoDB::Table', 2);
  });

  it('turns on backups and TTL for every table (privacy plan)', () => {
    for (const stage of ['dev', 'prod'] as const) {
      templateFor(stage).allResourcesProperties('AWS::DynamoDB::Table', {
        BillingMode: 'PAY_PER_REQUEST',
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
        TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
      });
    }
  });

  it('protects prod tables from deletion', () => {
    const tables = templateFor('prod').findResources('AWS::DynamoDB::Table');
    for (const table of Object.values(tables)) {
      expect(table.DeletionPolicy).toBe('Retain');
      expect(table.Properties.DeletionProtectionEnabled).toBe(true);
    }
  });

  it('lets dev tables be deleted (dev can be reset)', () => {
    const tables = templateFor('dev').findResources('AWS::DynamoDB::Table');
    for (const table of Object.values(tables)) {
      expect(table.DeletionPolicy).toBe('Delete');
    }
  });

  it('adds the GSI1 index to the log table', () => {
    templateFor('dev').hasResourceProperties('AWS::DynamoDB::Table', {
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({ IndexName: 'GSI1' }),
      ]),
    });
  });
});
