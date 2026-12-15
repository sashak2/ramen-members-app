import { Api } from './api';
import { CfnOutput, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { REGION, Stage } from './config';
import { Data } from './data';
import { Seed } from './seed';
import { Web } from './web';
import { Auth } from './auth';

// Extra settings for our stack, on top of the normal StackProps.
export interface RamenAppStackProps extends StackProps {
  stage: Stage;
  senderEmail: string;
}

// One complete copy of the app: tables, API, web app and login.
export class RamenAppStack extends Stack {
  constructor(scope: Construct, id: string, props: RamenAppStackProps) {
    // "...props" copies all the settings we were given; then we add one more.
    // Prod gets termination protection: CloudFormation refuses to delete the
    // stack (also "cdk destroy") until someone turns the protection off.
    super(scope, id, {
      ...props,
      terminationProtection: props.stage === 'prod',
    });

    const isProd = props.stage === 'prod';
    const data = new Data(this, 'Data', { isProd });

    // Show the generated table names after "cdk deploy".
    new CfnOutput(this, 'AppTableName', { value: data.appTable.tableName });
    new CfnOutput(this, 'LogTableName', { value: data.logTable.tableName });

    // M4.5: CONFIG / RULES and the made-up branches, filled in on every deploy.
    new Seed(this, 'Seed', { appTable: data.appTable });

    // Order matters: the API needs the user pool and the web address.
    const auth = new Auth(this, 'Auth', {
      stage: props.stage,
      senderEmail: props.senderEmail,
    });
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', {
      value: auth.webClient.userPoolClientId,
    });

    const web = new Web(this, 'Web', { stage: props.stage });
    new CfnOutput(this, 'WebUrl', { value: web.url });
    new CfnOutput(this, 'WebDistributionId', { value: web.distributionId });

    const api = new Api(this, 'Api', {
      stage: props.stage,
      userPool: auth.userPool,
      webClient: auth.webClient,
      webUrl: web.url,
      appTable: data.appTable,
      logTable: data.logTable,
    });
    new CfnOutput(this, 'ApiUrl', { value: api.url });

    // M5.1: upload the web app with /config.json, now that every value exists.
    web.deployApp({
      stage: props.stage,
      region: REGION,
      userPoolId: auth.userPool.userPoolId,
      userPoolClientId: auth.webClient.userPoolClientId,
      apiUrl: api.url,
    });
  }
}
