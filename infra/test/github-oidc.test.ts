import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { GITHUB_REPO, STAGES } from '../lib/config';
import { GitHubOidcStack } from '../lib/github-oidc-stack';

const stack = new GitHubOidcStack(new App(), 'OidcTest', {
  env: { account: '111111111111', region: 'ca-central-1' },
});
const template = Template.fromStack(stack);

// Find the role for one stage by its name.
function roleFor(stage: string) {
  const roles = template.findResources('AWS::IAM::Role', {
    Properties: { RoleName: `ramen-github-deploy-${stage}` },
  });
  const [role] = Object.values(roles);
  return role;
}

describe('GitHub OIDC stack', () => {
  it('uses real GitHub ids in config.ts (numbers, not placeholders)', () => {
    expect(GITHUB_REPO.ownerId).toMatch(/^\d+$/);
    expect(GITHUB_REPO.repoId).toMatch(/^\d+$/);
  });

  it('creates one GitHub OIDC provider for AWS STS', () => {
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
  });

  it('has no Lambda functions (no helper code that would need logs)', () => {
    template.resourceCountIs('AWS::Lambda::Function', 0);
  });

  it('creates exactly one role per stage', () => {
    template.resourceCountIs('AWS::IAM::Role', STAGES.length);
  });
});

describe.each(STAGES)('deploy role (%s)', (stage) => {
  const role = roleFor(stage);

  it('trusts only its own GitHub environment in our repo (exact match)', () => {
    const statements = role.Properties.AssumeRolePolicyDocument.Statement;
    expect(statements).toHaveLength(1);
    const [trust] = statements;
    expect(trust.Action).toBe('sts:AssumeRoleWithWebIdentity');
    // Only exact matches: a wildcard ("StringLike") could let in other repos.
    expect(Object.keys(trust.Condition)).toEqual(['StringEquals']);
    const { ownerId, repoId } = GITHUB_REPO;
    expect(trust.Condition.StringEquals).toEqual({
      'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
      'token.actions.githubusercontent.com:sub': `repo:sashak2@${ownerId}/ramen-members-app@${repoId}:environment:${stage}`,
    });
  });

  it('may only assume the CDK bootstrap roles', () => {
    const policies = template.findResources('AWS::IAM::Policy');
    // The policy attached to this role.
    const mine = Object.values(policies).filter((policy) =>
      JSON.stringify(policy.Properties.Roles).includes(`DeployRole${stage}`),
    );
    expect(mine).toHaveLength(1);
    const statements = mine[0].Properties.PolicyDocument.Statement;
    expect(statements).toHaveLength(1);
    expect(statements[0].Effect).toBe('Allow');
    expect(statements[0].Action).toEqual(['sts:AssumeRole', 'sts:TagSession']);
    const resources = statements[0].Resource as string[];
    expect(resources).toEqual([
      'arn:aws:iam::111111111111:role/cdk-hnb659fds-deploy-role-111111111111-ca-central-1',
      'arn:aws:iam::111111111111:role/cdk-hnb659fds-file-publishing-role-111111111111-ca-central-1',
      'arn:aws:iam::111111111111:role/cdk-hnb659fds-lookup-role-111111111111-ca-central-1',
    ]);
  });

  it('has no other permissions (no managed policies)', () => {
    expect(role.Properties.ManagedPolicyArns).toBeUndefined();
    expect(role.Properties.Policies).toBeUndefined();
  });

  it('shows its ARN as a stack output', () => {
    const outputs = Object.keys(template.findOutputs('*'));
    expect(outputs.some((key) => key.startsWith(`DeployRoleArn${stage}`))).toBe(
      true,
    );
  });
});
