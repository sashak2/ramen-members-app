import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

// Build a stack in memory (no AWS needed).
function stackFor(stage: Stage): RamenAppStack {
  return new RamenAppStack(new App(), `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
}

describe('RamenApp stack', () => {
  it('turns on termination protection in prod (step 17)', () => {
    expect(stackFor('prod').terminationProtection).toBe(true);
  });

  it('leaves dev deletable (dev can be reset)', () => {
    expect(stackFor('dev').terminationProtection).toBe(false);
  });
});
