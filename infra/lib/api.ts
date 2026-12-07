import * as path from 'node:path';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { Stage } from './config';

export interface ApiProps {
  stage: Stage;
}

// The HTTP API and its Lambda functions. For now: only GET /health.
export class Api extends Construct {
  public readonly url: string;

  constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);

    // Privacy plan: our own log group, kept 30 days, then deleted.
    const healthLogs = new logs.LogGroup(this, 'HealthLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // NodejsFunction bundles the TypeScript file (with esbuild) into one
    // small JavaScript file and uploads it as an asset.
    const healthFn = new NodejsFunction(this, 'HealthFn', {
      entry: path.join(__dirname, '../../api/src/health.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64, // cheaper than x86
      memorySize: 256,
      timeout: Duration.seconds(5),
      logGroup: healthLogs,
      environment: { STAGE: props.stage },
    });

    // No default stage: we create our own below, with throttling.
    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      createDefaultStage: false,
    });

    httpApi.addRoutes({
      path: '/health',
      methods: [apigw.HttpMethod.GET],
      integration: new HttpLambdaIntegration('HealthIntegration', healthFn),
    });

    // "$default" stage = the API's main URL, with no "/dev" in the path.
    // Throttling limits requests, so a bug or an attack can't run up a bill.
    // No accessLogSettings: access logs stay off (they would store IPs).
    const stage = httpApi.addStage('DefaultStage', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 10, burstLimit: 20 },
    });

    this.url = stage.url;
  }
}
