import { CfnOutput, Duration, Stack, StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { GITHUB_REPO, STAGES } from './config';

// The address of GitHub's token service (the OIDC "issuer").
const GITHUB_ISSUER = 'token.actions.githubusercontent.com';

// "hnb659fds" is CDK's default bootstrap qualifier: it is part of the names
// of the roles that "cdk bootstrap" created in step 8.
const QUALIFIER = 'hnb659fds';

// The CDK bootstrap roles that a deploy needs:
// - deploy-role: starts the CloudFormation deploy
// - file-publishing-role: uploads the Lambda code and web files to the bootstrap bucket
// - lookup-role: read-only, used by "cdk diff" and context lookups
// Not included: image-publishing-role (Docker images, which we don't use).
const BOOTSTRAP_ROLES = ['deploy-role', 'file-publishing-role', 'lookup-role'];

/**
 * Lets GitHub Actions sign in to AWS without stored keys (step 13).
 * Deployed once from the laptop: npx cdk deploy RamenGitHubOidc
 */
export class GitHubOidcStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    // Stop early if the ids in config.ts are not numbers.
    const onlyDigits = /^\d+$/;
    if (
      !onlyDigits.test(GITHUB_REPO.ownerId) ||
      !onlyDigits.test(GITHUB_REPO.repoId)
    ) {
      throw new Error(
        'GITHUB_REPO.ownerId and repoId in infra/lib/config.ts must be numbers (see step 13.2).',
      );
    }

    // 1. Tell IAM to trust tokens from GitHub, made for AWS STS ("audience").
    //    One provider per AWS account. No thumbprint: IAM checks GitHub's
    //    certificate itself.
    const provider = new iam.OidcProviderNative(this, 'GitHubProvider', {
      url: `https://${GITHUB_ISSUER}`,
      clientIds: ['sts.amazonaws.com'],
    });

    // The ARNs of the bootstrap roles in this account and region.
    const bootstrapRoleArns = BOOTSTRAP_ROLES.map(
      (role) =>
        `arn:aws:iam::${this.account}:role/cdk-${QUALIFIER}-${role}-${this.account}-${this.region}`,
    );

    // The start of the token's "sub" (subject) claim for our repo,
    // e.g. repo:sashak2@123/ramen-members-app@456
    const { owner, ownerId, name, repoId } = GITHUB_REPO;
    const repoSubject = `repo:${owner}@${ownerId}/${name}@${repoId}`;

    // 2. One role per stage (dev, prod).
    for (const stage of STAGES) {
      const role = new iam.Role(this, `DeployRole-${stage}`, {
        roleName: `ramen-github-deploy-${stage}`,
        description: `GitHub Actions deploys RamenApp-${stage} (environment "${stage}" only)`,
        maxSessionDuration: Duration.hours(1),
        // Trust policy: who may use this role. Only a GitHub Actions job of our
        // repo that runs in the GitHub environment with the same name.
        // StringEquals = exact match (no wildcards).
        assumedBy: new iam.OpenIdConnectPrincipal(provider, {
          StringEquals: {
            [`${GITHUB_ISSUER}:aud`]: 'sts.amazonaws.com',
            [`${GITHUB_ISSUER}:sub`]: `${repoSubject}:environment:${stage}`,
          },
        }),
      });

      // Permissions: what the role may do. Only switch to the bootstrap roles;
      // they do the real work, the same way as "cdk deploy" on the laptop.
      // (sts:TagSession lets the CDK CLI add session tags when it switches.)
      role.addToPolicy(
        new iam.PolicyStatement({
          actions: ['sts:AssumeRole', 'sts:TagSession'],
          resources: bootstrapRoleArns,
        }),
      );

      // Shown after deploy; stored as GitHub environment variables in step 14.
      new CfnOutput(this, `DeployRoleArn-${stage}`, { value: role.roleArn });
    }
  }
}
