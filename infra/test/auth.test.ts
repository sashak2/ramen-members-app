import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

describe.each(STAGES)('auth (%s)', (stage) => {
  const stack = new RamenAppStack(new App(), `AuthTest-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
  });
  const template = Template.fromStack(stack);
  const [pool] = Object.values(
    template.findResources('AWS::Cognito::UserPool'),
  );
  const [client] = Object.values(
    template.findResources('AWS::Cognito::UserPoolClient'),
  );

  it('has one user pool on the Essentials plan with email-code sign-in', () => {
    template.resourceCountIs('AWS::Cognito::UserPool', 1);
    expect(pool.Properties.UserPoolTier).toBe('ESSENTIALS');
    expect(
      pool.Properties.Policies.SignInPolicy.AllowedFirstAuthFactors,
    ).toContain('EMAIL_OTP');
    expect(pool.Properties.UsernameAttributes).toEqual(['email']);
    expect(pool.Properties.MfaConfiguration).toBe('OFF');
  });

  it('sends email through SES from the configured sender', () => {
    expect(pool.Properties.EmailConfiguration).toMatchObject({
      EmailSendingAccount: 'DEVELOPER',
      From: '"Ramen Shop (demo)" <test@example.com>',
    });
  });

  it('has the custom userId attribute (26 characters)', () => {
    expect(pool.Properties.Schema).toContainEqual(
      expect.objectContaining({
        Name: 'userId',
        AttributeDataType: 'String',
        Mutable: true,
        StringAttributeConstraints: { MinLength: '26', MaxLength: '26' },
      }),
    );
  });

  it('lets the web client read custom:userId but never write it', () => {
    expect(client.Properties.ReadAttributes).toContain('custom:userId');
    expect(client.Properties.WriteAttributes).not.toContain('custom:userId');
  });

  it('web client: email-code flow, no secret, no hosted pages, no user-existence leaks', () => {
    expect(client.Properties.ExplicitAuthFlows).toContain('ALLOW_USER_AUTH');
    expect(client.Properties.GenerateSecret).toBe(false);
    expect(client.Properties.AllowedOAuthFlowsUserPoolClient).toBe(false);
    expect(client.Properties.PreventUserExistenceErrors).toBe('ENABLED');
  });

  it('gives users 15 minutes to type the email code (M5.2)', () => {
    // AuthSessionValidity is in minutes; Cognito's default would be 3.
    expect(client.Properties.AuthSessionValidity).toBe(15);
  });

  it('has a "staff" group', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolGroup', {
      GroupName: 'staff',
    });
  });

  it('runs the userId trigger as a V2 pre token generation trigger', () => {
    expect(
      pool.Properties.LambdaConfig.PreTokenGenerationConfig.LambdaVersion,
    ).toBe('V2_0');
  });

  it('lets the trigger update users only in this user pool', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'cognito-idp:AdminUpdateUserAttributes',
            Resource: {
              'Fn::GetAtt': [Match.stringLikeRegexp('UserPool'), 'Arn'],
            },
          }),
        ],
      },
    });
  });

  it('protects the prod pool and lets the dev pool be deleted', () => {
    const [entry] = Object.values(
      template.findResources('AWS::Cognito::UserPool'),
    );
    if (stage === 'prod') {
      expect(entry.DeletionPolicy).toBe('Retain');
      expect(entry.Properties.DeletionProtection).toBe('ACTIVE');
    } else {
      expect(entry.DeletionPolicy).toBe('Delete');
      expect(entry.Properties.DeletionProtection).toBe('INACTIVE');
    }
  });

  it('outputs the pool and client ids for the web app', () => {
    template.hasOutput('UserPoolId', {});
    template.hasOutput('UserPoolClientId', {});
  });
});
