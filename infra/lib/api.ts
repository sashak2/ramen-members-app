import * as path from 'node:path';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { STAFF_SCOPE } from '../../api/src/lib/scopes';
import { Stage } from './config';

export interface ApiProps {
  stage: Stage;
  /** The user pool whose tokens the API accepts. */
  userPool: cognito.IUserPool;
  /** The web app's client: only tokens made for this client are accepted. */
  webClient: cognito.IUserPoolClient;
  /** The web app's address (CloudFront), the only site allowed to call the API. */
  webUrl: string;
  /** The RamenApp table (cards, rewards, CONFIG, branches…). */
  appTable: dynamodb.ITable;
}

// The Vite dev server on the laptop (M5+). Only the dev API allows it.
export const LOCAL_DEV_ORIGIN = 'http://localhost:5173';

// The HTTP API and its Lambda functions:
//   GET /health      no sign-in (smoke test)
//   /me/...          any signed-in member  → member function
//   /staff/...       staff group only (scope ramen/staff) → staff function
export class Api extends Construct {
  public readonly url: string;
  private readonly stage: Stage;

  constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);
    this.stage = props.stage;

    const healthFn = this.lambdaFunction('Health', 'health.ts');
    const memberFn = this.lambdaFunction('MemberApi', 'member.ts');
    const staffFn = this.lambdaFunction('StaffApi', 'staff.ts');

    // Both API functions read the RamenApp table (M4.4). Least privilege:
    // only GetItem (one item by key) and Query (one member's items), only on
    // this table. Not grantReadData(): it also allows Scan (read the WHOLE
    // table) and stream reads, which we never need. Writes come in M10
    // (staff only); the member API stays read-only.
    for (const fn of [memberFn, staffFn]) {
      fn.addEnvironment('APP_TABLE', props.appTable.tableName);
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['dynamodb:GetItem', 'dynamodb:Query'],
          resources: [props.appTable.tableArn],
        }),
      );
    }

    // No default stage: we create our own below, with throttling.
    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      createDefaultStage: false,
      // CORS: browsers only let these sites call the API. API Gateway answers
      // the browser's "may I?" (OPTIONS) request itself, without the authorizer.
      corsPreflight: {
        allowOrigins:
          props.stage === 'dev'
            ? [props.webUrl, LOCAL_DEV_ORIGIN]
            : [props.webUrl],
        allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST],
        allowHeaders: ['authorization', 'content-type'],
        maxAge: Duration.hours(1), // browsers may reuse the answer for an hour
      },
    });

    // The JWT authorizer: API Gateway checks every /me and /staff request's
    // token BEFORE a function runs (signature, expiry, issued by our user
    // pool, made for our web client). A bad token gets 401 and costs no
    // Lambda call. The functions then check the token type and the group.
    const authorizer = new HttpUserPoolAuthorizer(
      'CognitoAuthorizer',
      props.userPool,
      {
        userPoolClients: [props.webClient],
      },
    );

    httpApi.addRoutes({
      path: '/health',
      methods: [apigw.HttpMethod.GET],
      integration: new HttpLambdaIntegration('HealthIntegration', healthFn),
    });

    // One integration per function, shared by all its routes.
    const member = new HttpLambdaIntegration('MemberIntegration', memberFn);
    const staff = new HttpLambdaIntegration('StaffIntegration', staffFn);

    // Each route is listed on its own (no catch-all {proxy+}): a path we
    // didn't add answers 404 from API Gateway and never reaches our code.
    httpApi.addRoutes({
      path: '/me/ping',
      methods: [apigw.HttpMethod.GET],
      integration: member,
      authorizer,
    });
    // The member's own card (M6). Read-only: GetItem + Query (see above).
    httpApi.addRoutes({
      path: '/me/card',
      methods: [apigw.HttpMethod.GET],
      integration: member,
      authorizer,
    });
    httpApi.addRoutes({
      path: '/staff/ping',
      methods: [apigw.HttpMethod.GET],
      integration: staff,
      authorizer,
      // API Gateway also checks the group (M4.3): the token's "scope" claim
      // must contain ramen/staff, which only staff tokens have. A member
      // gets 403 from API Gateway; the function checks the group again.
      authorizationScopes: [STAFF_SCOPE],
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

  /** One Lambda function from api/src/<file>, with its own 30-day log group. */
  private lambdaFunction(name: string, file: string): NodejsFunction {
    // Privacy plan: our own log group, kept 30 days, then deleted.
    const logGroup = new logs.LogGroup(this, `${name}Logs`, {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // NodejsFunction bundles the TypeScript file (with esbuild) into one
    // small JavaScript file and uploads it as an asset.
    return new NodejsFunction(this, `${name}Fn`, {
      entry: path.join(__dirname, '../../api/src', file),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64, // cheaper than x86
      memorySize: 256,
      timeout: Duration.seconds(5),
      logGroup,
      environment: { STAGE: this.stage },
    });
  }
}
