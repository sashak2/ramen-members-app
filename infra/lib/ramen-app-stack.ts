import { Api } from './api';
import { CfnOutput, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Stage } from './config';
import { Data } from './data';
import { Web } from './web';
import { Auth } from './auth';

// Extra settings for our stack, on top of the normal StackProps.
export interface RamenAppStackProps extends StackProps {
  stage: Stage;
  senderEmail: string;
}

// One complete copy of the app. Later steps add Api, Web and Auth here.
export class RamenAppStack extends Stack {
  constructor(scope: Construct, id: string, props: RamenAppStackProps) {
    super(scope, id, props);

    const isProd = props.stage === 'prod';
    const data = new Data(this, 'Data', { isProd });

    // Show the generated table names after "cdk deploy".
    new CfnOutput(this, 'AppTableName', { value: data.appTable.tableName });
    new CfnOutput(this, 'LogTableName', { value: data.logTable.tableName });

    const api = new Api(this, 'Api', { stage: props.stage });
    new CfnOutput(this, 'ApiUrl', { value: api.url });

    const web = new Web(this, 'Web', { stage: props.stage });
    new CfnOutput(this, 'WebUrl', { value: web.url });
    new CfnOutput(this, 'WebDistributionId', { value: web.distributionId });

    const auth = new Auth(this, 'Auth', {
      stage: props.stage,
      senderEmail: props.senderEmail,
    });
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', {
      value: auth.webClient.userPoolClientId,
    });
  }
}
