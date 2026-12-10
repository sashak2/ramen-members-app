import * as fs from 'node:fs';
import * as path from 'node:path';
import { RemovalPolicy } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';
// "import type": only the type is used, so nothing from web/ is bundled here.
import type { WebAppConfig } from '../../web/src/config';
import { Stage } from './config';

// Where Vite puts the built web app (web/dist), seen from this file.
const WEB_DIST = path.join(__dirname, '../../web/dist');

export interface WebProps {
  stage: Stage;
}

export class Web extends Construct {
  readonly url: string;
  readonly distributionId: string;
  private readonly bucket: s3.Bucket;
  private readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: WebProps) {
    super(scope, id);

    if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
      throw new Error(
        `No web build found in ${WEB_DIST}. Run "npm run build -w @ramen/web" first.`,
      );
    }
    // M5.1: config.json comes from CDK (deployApp below), never from the build.
    // Two files with the same name in one upload would make the result unclear.
    if (fs.existsSync(path.join(WEB_DIST, 'config.json'))) {
      throw new Error(
        `${WEB_DIST} contains config.json. Remove it from web/public and build again: CDK writes config.json.`,
      );
    }

    const isProd = props.stage === 'prod';

    // 1. A private bucket for the built web files. Nobody can read it directly;
    //    only CloudFront can (see the origin below).
    this.bucket = new s3.Bucket(this, 'Bucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      // No autoDeleteObjects: it adds a helper Lambda without its own log group.
      // No serverAccessLogsBucket: access logs stay off (privacy plan).
    });

    // 2. CloudFront: the HTTPS address people open. It reads the bucket through
    //    Origin Access Control (OAC), so the bucket can stay private.
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `RamenApp ${props.stage} web`,
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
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

    this.url = `https://${this.distribution.distributionDomainName}`;
    this.distributionId = this.distribution.distributionId;
  }

  /**
   * Uploads the app (web/dist) plus /config.json with the given settings.
   * A separate method because the settings need the API's address, and the
   * API is created after this construct (it needs our web address for CORS).
   * The settings are "tokens" (real values exist only after deploy);
   * CloudFormation fills them in when it runs the upload.
   */
  deployApp(config: WebAppConfig): void {
    // Upload web/dist + config.json on every deploy, then clear the CloudFront
    // cache. BucketDeployment runs a helper Lambda, so it gets its own 30-day
    // log group. "no-cache" applies to config.json too: a new deploy may
    // change it, so browsers must check for a new copy every time.
    const deployLogs = new logs.LogGroup(this, 'DeployLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new s3deploy.BucketDeployment(this, 'Deploy', {
      sources: [
        s3deploy.Source.asset(WEB_DIST),
        // jsonData writes an object as a JSON file; tokens are filled in at deploy.
        s3deploy.Source.jsonData('config.json', config),
      ],
      destinationBucket: this.bucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
      cacheControl: [s3deploy.CacheControl.noCache()],
      memoryLimit: 512,
      logGroup: deployLogs,
    });
  }
}
