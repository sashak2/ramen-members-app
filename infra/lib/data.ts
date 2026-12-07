import { RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';

// Settings this construct needs from outside.
export interface DataProps {
  isProd: boolean;
}

// The two DynamoDB tables: RamenApp (cards, rewards, visits...) and
// RamenLog (append-only audit log). See the data model on the whiteboard.
export class Data extends Construct {
  // "readonly": other code can read these, but can't replace them.
  public readonly appTable: dynamodb.Table;
  public readonly logTable: dynamodb.Table;

  constructor(scope: Construct, id: string, props: DataProps) {
    super(scope, id);

    // Settings shared by both tables (privacy + safety from day 1).
    const shared = {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST, // on-demand: ~$0 when idle
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true }, // backups, 35 days
      timeToLiveAttribute: 'expiresAt', // DynamoDB deletes items after this time
      deletionProtection: props.isProd, // prod tables can't be deleted by accident
      removalPolicy: props.isProd
        ? RemovalPolicy.RETAIN
        : RemovalPolicy.DESTROY,
    };

    this.appTable = new dynamodb.Table(this, 'AppTable', shared);

    this.logTable = new dynamodb.Table(this, 'LogTable', shared);
    // GSI1: one member's history, newest first, for the admin screen.
    this.logTable.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
    });
  }
}
