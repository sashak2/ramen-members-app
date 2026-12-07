import * as fs from 'node:fs';
import * as path from 'node:path';
import { RemovalPolicy } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';
import { Stage } from './config';

// Where Vite puts the built web app (web/dist), seen from this file.
const WEB_DIST = path.join(__dirname, '../../web/dist');

export interface WebProps {
  stage: Stage;
}

export class Web extends Construct {
  readonly url: string;
  readonly distributionId: string;

  constructor(scope: Construct, id: string, props: WebProps) {
    super(scope, id);

    if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
      throw new Error(
        `No web build found in ${WEB_DIST}. Run "npm run build -w @ramen/web" first.`,
      );
    }

    const isProd = props.stage === 'prod';

    // 1. A private bucket for the built web files. Nobody can read it directly;
    //    only CloudFront can (see the origin below).
    const bucket = new s3.Bucket(this, 'Bucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      // No autoDeleteObjects: it adds a helper Lambda without its own log group.
      // No serverAccessLogsBucket: access logs stay off (privacy plan).
    });

    // 2. CloudFront: the HTTPS address people open. It reads the bucket through
    //    Origin Access Control (OAC), so the bucket can stay private.
    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `RamenApp ${props.stage} web`,
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy:
          cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
      },
      // Single-page app: unknown paths (e.g. /staff) get index.html, and React decides.
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 200,
        responsePagePath: '/index.html',
      })),
      // No enableLogging: CloudFront access logs stay off (privacy plan).
    });

    // 3. Upload web/dist to the bucket on every deploy, then clear the CloudFront cache.
    //    BucketDeployment runs a helper Lambda, so it gets its own 30-day log group.
    const deployLogs = new logs.LogGroup(this, 'DeployLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new s3deploy.BucketDeployment(this, 'Deploy', {
      sources: [s3deploy.Source.asset(WEB_DIST)],
      destinationBucket: bucket,
      distribution,
      distributionPaths: ['/*'],
      cacheControl: [s3deploy.CacheControl.noCache()],
      memoryLimit: 512,
      logGroup: deployLogs,
    });

    this.url = `https://${distribution.distributionDomainName}`;
    this.distributionId = distribution.distributionId;
  }
}
