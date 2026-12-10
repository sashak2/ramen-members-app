import * as fs from 'node:fs';
import * as path from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { parseWebAppConfig } from '../../web/src/config';
import { STAGES } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

// M5.1: CDK uploads /config.json next to the web app. Its values (pool id,
// client id, API address) only exist after deploy, so the synthesized file
// holds "markers" like <<marker:0xbaba:0>>, and the upload's SourceMarkers
// say what CloudFormation puts in their place.
describe.each(STAGES)('web config.json (%s)', (stage) => {
  const app = new App();
  const stack = new RamenAppStack(app, `WebConfigTest-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  // synth() writes the template and the assets (folders) to a temp folder.
  const assembly = app.synth();
  const template = Template.fromStack(stack);

  const deployments = Object.values(
    template.findResources('Custom::CDKBucketDeployment'),
  );
  const [deploy] = deployments;
  const keys = deploy.Properties.SourceObjectKeys as string[];
  // No markers at all (undefined) when no source has deploy-time values.
  const markers = (deploy.Properties.SourceMarkers ?? []) as Record<
    string,
    unknown
  >[];

  // Each source is an asset folder named after its hash; find the config one.
  const index = keys.findIndex((key) =>
    fs.existsSync(configPath(assembly.directory, key)),
  );
  // If config.json is missing, use '{}' so the first test fails clearly
  // (instead of the whole file crashing before any test runs).
  const file =
    index >= 0
      ? fs.readFileSync(configPath(assembly.directory, keys[index]), 'utf8')
      : '{}';
  const config = JSON.parse(file) as Record<string, string>;
  const configMarkers = markers[index] ?? {};

  /** The logical id CDK gave the one resource of this type. */
  function logicalId(type: string): string {
    const ids = Object.keys(template.findResources(type));
    expect(ids).toHaveLength(1);
    return ids[0];
  }

  it('uploads the app and config.json in ONE deployment', () => {
    expect(deployments).toHaveLength(1);
    expect(keys).toHaveLength(2);
    expect(index).toBeGreaterThanOrEqual(0);
  });

  it('has the stage and the region as plain values', () => {
    expect(config.stage).toBe(stage);
    expect(config.region).toBe('ca-central-1');
  });

  it('fills in the user pool, the web client and the API at deploy time', () => {
    expect(configMarkers[config.userPoolId]).toEqual({
      Ref: logicalId('AWS::Cognito::UserPool'),
    });
    expect(configMarkers[config.userPoolClientId]).toEqual({
      Ref: logicalId('AWS::Cognito::UserPoolClient'),
    });
    // apiUrl = "https://<api id>.execute-api.ca-central-1.<URL suffix>/"
    const apiMarker = /^https:\/\/(<<marker:[^>]+>>)\.execute-api\./.exec(
      config.apiUrl,
    );
    expect(apiMarker).not.toBeNull();
    expect(configMarkers[apiMarker![1]]).toEqual({
      Ref: logicalId('AWS::ApiGatewayV2::Api'),
    });
  });

  it('is a valid web config once CloudFormation fills in the values', () => {
    // Pretend to be CloudFormation: put realistic values in place of the markers.
    const fakeValues = new Map<string, string>([
      [
        JSON.stringify({ Ref: logicalId('AWS::Cognito::UserPool') }),
        'ca-central-1_AbC123xyZ',
      ],
      [
        JSON.stringify({ Ref: logicalId('AWS::Cognito::UserPoolClient') }),
        '1example23456789abcdefghij',
      ],
      [
        JSON.stringify({ Ref: logicalId('AWS::ApiGatewayV2::Api') }),
        'abc123defg',
      ],
      [JSON.stringify({ Ref: 'AWS::URLSuffix' }), 'amazonaws.com'],
    ]);
    let filled = file;
    for (const [marker, value] of Object.entries(configMarkers)) {
      const fake = fakeValues.get(JSON.stringify(value));
      expect(fake, `no fake value for ${JSON.stringify(value)}`).toBeDefined();
      filled = filled.replaceAll(marker, fake!);
    }
    expect(parseWebAppConfig(JSON.parse(filled))).toStrictEqual({
      stage,
      region: 'ca-central-1',
      userPoolId: 'ca-central-1_AbC123xyZ',
      userPoolClientId: '1example23456789abcdefghij',
      apiUrl: 'https://abc123defg.execute-api.ca-central-1.amazonaws.com/',
    });
  });
});

/** Where synth put the config.json of the asset with this object key. */
function configPath(outDir: string, key: string): string {
  // The key is "<hash>.zip"; the staged folder is "asset.<hash>".
  return path.join(outDir, `asset.${key.replace(/\.zip$/, '')}`, 'config.json');
}
