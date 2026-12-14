import * as fs from 'node:fs';
import * as path from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';

describe.each(STAGES)('web (%s)', (stage) => {
  const stack = new RamenAppStack(new App(), `WebTest-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
  });
  const template = Template.fromStack(stack);

  it('has one private bucket with no public access and HTTPS only', () => {
    template.resourceCountIs('AWS::S3::Bucket', 1);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    // enforceSSL adds a bucket policy that denies plain HTTP.
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('lets only CloudFront read the bucket (Origin Access Control)', () => {
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Allow',
            Principal: { Service: 'cloudfront.amazonaws.com' },
          }),
        ]),
      },
    });
  });

  it('serves the app over HTTPS with security headers', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
          ResponseHeadersPolicyId:
            cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS
              .responseHeadersPolicyId,
        }),
      }),
    });
  });

  it('keeps S3 and CloudFront access logs off (privacy plan)', () => {
    for (const bucket of Object.values(
      template.findResources('AWS::S3::Bucket'),
    )) {
      expect(bucket.Properties?.LoggingConfiguration).toBeUndefined();
    }
    for (const dist of Object.values(
      template.findResources('AWS::CloudFront::Distribution'),
    )) {
      expect(dist.Properties.DistributionConfig.Logging).toBeUndefined();
    }
  });

  it('keeps the bucket in prod and deletes it in dev', () => {
    const [bucket] = Object.values(template.findResources('AWS::S3::Bucket'));
    expect(bucket.DeletionPolicy).toBe(stage === 'prod' ? 'Retain' : 'Delete');
  });

  it('outputs the web address', () => {
    template.hasOutput('WebUrl', {});
  });
});

// M5.2: the built service worker (web/dist/sw.js, made by "npm run build -w
// @ramen/web", which infra's pretest runs) must not answer /config.json with
// index.html when someone opens it in a tab. Not per stage: one build for both.
describe('web service worker', () => {
  const sw = fs.readFileSync(
    path.join(__dirname, '../../web/dist/sw.js'),
    'utf8',
  );

  it('answers page loads with index.html, except /config.json', () => {
    // The minified rule looks like:
    // NavigationRoute(e.createHandlerBoundToURL("index.html"),{denylist:[/^\/config\.json$/]})
    // String.raw keeps the backslashes as they are, so the text below is
    // exactly what sw.js contains.
    expect(sw).toContain('createHandlerBoundToURL("index.html")');
    expect(sw).toContain(String.raw`{denylist:[/^\/config\.json$/]}`);
  });

  // M9.3: the staff camera file (jsQR) is its own file, loaded only by the
  // scan screen; phones must not pre-download it with the rest of the app.
  it('pre-downloads the app but not the staff camera file', () => {
    const assets = fs.readdirSync(
      path.join(__dirname, '../../web/dist/assets'),
    );
    const camera = assets.filter((f) => /^CameraView-.*\.js$/.test(f));
    const main = assets.filter((f) => /^index-.*\.js$/.test(f));
    expect(camera).toHaveLength(1);
    expect(main).toHaveLength(1);
    expect(sw).toContain(`assets/${main[0]}`);
    expect(sw).not.toContain(camera[0]);
  });
});
