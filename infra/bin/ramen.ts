import { App, Tags } from 'aws-cdk-lib';
import { REGION, STAGES } from '../lib/config';
import { GitHubOidcStack } from '../lib/github-oidc-stack';
import { RamenAppStack } from '../lib/ramen-app-stack';

const app = new App();
const senderEmail: unknown = app.node.tryGetContext('senderEmail');
if (typeof senderEmail !== 'string' || !senderEmail.includes('@')) {
  throw new Error(
    'Missing CDK context "senderEmail". Add it to %USERPROFILE%\\.cdk.json (see step 12.2).',
  );
}

// Create one stack per stage: RamenApp-dev and RamenApp-prod.
for (const stage of STAGES) {
  const stack = new RamenAppStack(app, `RamenApp-${stage}`, {
    stage,
    senderEmail,
    env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION },
  });
  // Tags help you find (and count the cost of) everything in the console.
  Tags.of(stack).add('project', 'ramen-members-app');
  Tags.of(stack).add('stage', stage);
}

// Step 13: the GitHub OIDC provider and the two deploy roles.
// Deployed once from the laptop; GitHub Actions never deploys this stack.
const oidcStack = new GitHubOidcStack(app, 'RamenGitHubOidc', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION },
  terminationProtection: true, // "cdk destroy" must not delete it by mistake
});
Tags.of(oidcStack).add('project', 'ramen-members-app');
