import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { templateFor } from './helpers';

// M7.2: the QR signing key in Secrets Manager, readable by the member
// function (to sign codes). M9.2 adds the staff function on purpose (to
// check them); nothing else may read it.
describe.each(STAGES)('QR signing key (%s)', (stage) => {
  const template = templateFor(stage);
  const secrets = template.findResources('AWS::SecretsManager::Secret');
  const [secretId] = Object.keys(secrets);
  const secret = secrets[secretId];

  it('is one secret that AWS generates: 64 letters and digits', () => {
    expect(Object.keys(secrets)).toHaveLength(1);
    expect(secret.Properties.GenerateSecretString).toStrictEqual({
      PasswordLength: 64,
      ExcludePunctuation: true,
      IncludeSpace: false,
    });
  });

  it('has no value in the template and no fixed name', () => {
    expect(secret.Properties.SecretString).toBeUndefined();
    expect(secret.Properties.Name).toBeUndefined();
  });

  it('is deleted with the stack, in every stage', () => {
    expect(secret.DeletionPolicy).toBe('Delete');
    expect(secret.UpdateReplacePolicy).toBe('Delete');
  });

  it('uses the free AWS managed key (no KMS key of our own) and no rotation', () => {
    expect(secret.Properties.KmsKeyId).toBeUndefined();
    expect(template.findResources('AWS::KMS::Key')).toStrictEqual({});
    expect(
      template.findResources('AWS::SecretsManager::RotationSchedule'),
    ).toStrictEqual({});
  });

  // Every IAM statement in the stack that mentions Secrets Manager.
  const statements = Object.values(
    template.findResources('AWS::IAM::Policy'),
  ).flatMap((policy) => {
    const props = policy.Properties as {
      Roles: unknown[];
      PolicyDocument: {
        Statement: { Action: string | string[]; Resource: unknown }[];
      };
    };
    return props.PolicyDocument.Statement.filter((s) =>
      JSON.stringify(s.Action).includes('secretsmanager:'),
    ).map((s) => ({ roles: JSON.stringify(props.Roles), statement: s }));
  });

  it('only the member and staff functions may read it, with GetSecretValue on this secret', () => {
    expect(statements).toHaveLength(2);
    expect(statements.map((s) => s.roles).join(' ')).toMatch(
      /MemberApiFnServiceRole.*StaffApiFnServiceRole|StaffApiFnServiceRole.*MemberApiFnServiceRole/,
    );
    for (const { roles, statement } of statements) {
      expect(roles).not.toContain('HealthFn');
      expect(statement.Action).toBe('secretsmanager:GetSecretValue');
      expect(statement.Resource).toStrictEqual({ Ref: secretId });
    }
  });

  it('tells only the member and staff functions where it is (its ARN, not its value)', () => {
    const functions = template.findResources('AWS::Lambda::Function');
    const withKey = Object.entries(functions).filter(([, fn]) =>
      JSON.stringify(fn.Properties.Environment ?? {}).includes(
        'QR_KEY_SECRET_ARN',
      ),
    );
    expect(withKey.map(([id]) => id).sort()).toStrictEqual([
      expect.stringContaining('MemberApiFn'),
      expect.stringContaining('StaffApiFn'),
    ]);
    for (const [, fn] of withKey) {
      expect(
        fn.Properties.Environment.Variables.QR_KEY_SECRET_ARN,
      ).toStrictEqual({ Ref: secretId });
    }
  });
});
