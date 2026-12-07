import { Api } from './api';
import { CfnOutput, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Stage } from './config';
import { Data } from './data';

// Extra settings for our stack, on top of the normal StackProps.
export interface RamenAppStackProps extends StackProps {
  stage: Stage;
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
  }
}
