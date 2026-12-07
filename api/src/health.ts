import type { APIGatewayProxyResultV2 } from 'aws-lambda';

// GET /health: a tiny "are you alive?" check for the smoke test.
// It reads no data and logs nothing (privacy plan: no logs we don't need).
// Lambda passes the request as an argument, but we don't need it here.
export async function handler(): Promise<APIGatewayProxyResultV2> {
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      status: 'ok',
      stage: process.env.STAGE ?? 'unknown',
    }),
  };
}
