// The safety rule of the DynamoDB Local helpers: these tests create and
// delete tables, so they must never reach real AWS.

import { describe, expect, it } from 'vitest';
import { localEndpoint } from './local-dynamo';

describe('localEndpoint', () => {
  it('uses port 8000 on this computer by default', () => {
    expect(localEndpoint({})).toBe('http://localhost:8000');
  });

  it.each(['http://localhost:8001', 'http://127.0.0.1:8000'])(
    'accepts %s',
    (endpoint) => {
      expect(localEndpoint({ DYNAMODB_ENDPOINT: endpoint })).toBe(endpoint);
    },
  );

  it.each([
    'https://dynamodb.ca-central-1.amazonaws.com',
    'http://localhost.example.com:8000',
    'http://10.0.0.5:8000',
  ])('refuses %s', (endpoint) => {
    expect(() => localEndpoint({ DYNAMODB_ENDPOINT: endpoint })).toThrow(
      'must point at this computer',
    );
  });
});
