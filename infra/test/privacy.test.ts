import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES, Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

function templateFor(stage: Stage): Template {
  const app = new App();
  const stack = new RamenAppStack(app, `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  return Template.fromStack(stack);
}

// These tests check the privacy plan for EVERY resource, including
// ones added later. If a new part breaks a rule, the test fails.
describe.each(STAGES)('privacy rules (%s)', (stage) => {
  const template = templateFor(stage);

  it('keeps every log group for 30 days', () => {
    const logGroups = template.findResources('AWS::Logs::LogGroup');
    expect(Object.keys(logGroups).length).toBeGreaterThan(0);
    for (const logGroup of Object.values(logGroups)) {
      expect(logGroup.Properties.RetentionInDays).toBe(30);
    }
  });

  it('gives every Lambda function its own log group', () => {
    // Without this, Lambda creates a log group that never expires.
    const functions = template.findResources('AWS::Lambda::Function');
    for (const fn of Object.values(functions)) {
      expect(fn.Properties.LoggingConfig?.LogGroup).toBeDefined();
    }
  });

  it('never turns on API access logs (they would store IP addresses)', () => {
    const stages = template.findResources('AWS::ApiGatewayV2::Stage');
    for (const apiStage of Object.values(stages)) {
      expect(apiStage.Properties.AccessLogSettings).toBeUndefined();
    }
  });

  it('asks members for their email only (no name, phone or birthday)', () => {
    const [pool] = Object.values(
      template.findResources('AWS::Cognito::UserPool'),
    );
    // Schema = the user attributes this pool defines: the email and our own id.
    const names = pool.Properties.Schema.map(
      (attribute: { Name: string }) => attribute.Name,
    );
    expect(names.sort()).toEqual(['email', 'userId']);
  });

  it('sends login emails through SES in Canada (ca-central-1)', () => {
    const [pool] = Object.values(
      template.findResources('AWS::Cognito::UserPool'),
    );
    expect(
      JSON.stringify(pool.Properties.EmailConfiguration.SourceArn),
    ).toContain(':ses:ca-central-1:');
  });

  it('puts no email address into any Lambda environment', () => {
    const functions = template.findResources('AWS::Lambda::Function');
    for (const fn of Object.values(functions)) {
      expect(JSON.stringify(fn.Properties.Environment ?? {})).not.toContain(
        '@',
      );
    }
  });

  it('throttles the API', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: {
        ThrottlingRateLimit: 10,
        ThrottlingBurstLimit: 20,
      },
    });
  });
});
