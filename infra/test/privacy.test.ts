import * as fs from 'node:fs';
import * as path from 'node:path';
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

// M5.4: the web app itself loads nothing from other sites: no web fonts, no
// analytics or ad scripts, no images from elsewhere (each would tell that site
// about every visit). Checks the BUILT app (infra's pretest builds web/dist).
// The JavaScript is left out: Amplify builds the Cognito address at run time
// and its error texts contain links, so DevTools → Network is the check for
// what the code calls (see docs/privacy-checks.md).
describe('web app privacy', () => {
  const dist = path.join(__dirname, '../../web/dist');
  const files = [
    'index.html',
    'manifest.webmanifest',
    ...fs
      .readdirSync(path.join(dist, 'assets'))
      .filter((name) => name.endsWith('.css'))
      .map((name) => `assets/${name}`),
  ];

  it.each(files)('%s loads nothing from another site', (file) => {
    const text = fs.readFileSync(path.join(dist, file), 'utf8');
    // "//host" also counts: it means "same protocol, other site".
    expect(text).not.toMatch(/(https?:)?\/\/[a-z0-9-]+\.[a-z]/i);
    expect(text).not.toMatch(/@import/i); // CSS pulling in other CSS
  });

  it('checks at least the page and one stylesheet', () => {
    expect(files).toContain('index.html');
    expect(files.some((file) => file.endsWith('.css'))).toBe(true);
  });
});
