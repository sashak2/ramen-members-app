import * as path from 'node:path';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { REGION, Stage } from './config';

export interface AuthProps {
  stage: Stage;
  /** The SES-verified address that sends the login codes (kept out of the repo). */
  senderEmail: string;
}

export class Auth extends Construct {
  readonly userPool: cognito.UserPool;
  readonly webClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: AuthProps) {
    super(scope, id);
    const isProd = props.stage === 'prod';

    // 1. The user pool: one user per email address, login with an email code
    //    (8 digits; the sign-up confirmation code has 6).
    this.userPool = new cognito.UserPool(this, 'UserPool', {
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      signInCaseSensitive: false,
      // Email OTP is the login method. CDK requires password to stay allowed too,
      // but members never set one (sign-up without a password).
      signInPolicy: {
        allowedFirstAuthFactors: { password: true, emailOtp: true },
      },
      mfa: cognito.Mfa.OFF, // passwordless sign-in can't be combined with MFA
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      standardAttributes: { email: { required: true, mutable: true } },
      // Our own id. Mutable, so the trigger can set it after sign-up;
      // the app client below can read it but never write it.
      customAttributes: {
        userId: new cognito.StringAttribute({
          minLen: 26,
          maxLen: 26,
          mutable: true,
        }),
      },
      // Email OTP only works with your own SES sender (not Cognito's built-in email).
      email: cognito.UserPoolEmail.withSES({
        fromEmail: props.senderEmail,
        fromName: 'Ramen Shop (demo)',
        sesRegion: REGION,
      }),
      deletionProtection: isProd,
      removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // 2. The "staff" group. Only the owner / manager adds people to it.
    this.userPool.addGroup('StaffGroup', {
      groupName: 'staff',
      description: 'Shop staff: can use the scanner and the /staff API',
    });

    // 3. The app client the web app uses. No secret (a browser can't keep one).
    this.webClient = this.userPool.addClient('WebClient', {
      authFlows: { user: true }, // choice-based sign-in (USER_AUTH): email OTP
      generateSecret: false,
      disableOAuth: true, // no hosted login pages; the app has its own screens
      preventUserExistenceErrors: true, // don't reveal which emails have accounts
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      // M5.2: time to finish a sign-in step, e.g. to type the email code
      // (AWS default 3 minutes, allowed 3 to 15). Codes can land in the spam
      // folder (gmail.com sender, no DKIM), and 3 minutes was too tight.
      authSessionValidity: Duration.minutes(15),
      readAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, emailVerified: true })
        .withCustomAttributes('userId'),
      // custom:userId is NOT here: a user must never change their own id.
      writeAttributes: new cognito.ClientAttributes().withStandardAttributes({
        email: true,
      }),
    });

    // 4. Trigger: give every user our own id and put it in the access token.
    const triggerLogs = new logs.LogGroup(this, 'PreTokenLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const preToken = new NodejsFunction(this, 'PreTokenFn', {
      entry: path.join(__dirname, '../../api/src/triggers/pre-token.ts'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5), // Cognito waits at most 5 seconds for a trigger
      logGroup: triggerLogs,
    });
    this.userPool.addTrigger(
      cognito.UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG,
      preToken,
      cognito.LambdaVersion.V2_0, // V2 can change the access token (Essentials plan)
    );

    // Allow the trigger to save custom:userId on users of THIS pool only.
    // A separate Policy (not addToRolePolicy) avoids a circular dependency:
    // the pool needs the function, and this permission needs the pool.
    new iam.Policy(this, 'PreTokenSaveUserId', {
      roles: [preToken.role!],
      statements: [
        new iam.PolicyStatement({
          actions: ['cognito-idp:AdminUpdateUserAttributes'],
          resources: [this.userPool.userPoolArn],
        }),
      ],
    });
  }
}
