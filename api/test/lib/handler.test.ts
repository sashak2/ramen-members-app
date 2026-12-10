import { describe, expect, it } from 'vitest';
import { createApiHandler } from '../../src/lib/handler';
import { json } from '../../src/lib/http';
import {
  bodyOf,
  fakeEvent,
  memberClaims,
  staffClaims,
  STAFF_ID,
} from './fake-event';

// A handler with test routes; its log lines are collected in `lines`.
function makeHandler(requireGroup?: string) {
  const lines: string[] = [];
  const handler = createApiHandler({
    fn: 'test-api',
    requireGroup,
    write: (line) => lines.push(line),
    routes: {
      'GET /x/ok': async ({ caller }) => json(200, { userId: caller.userId }),
      'GET /x/crash': async () => {
        throw new Error('database said no for a@example.com');
      },
    },
  });
  return { handler, lines };
}

describe('createApiHandler', () => {
  it('runs the route for a valid caller', async () => {
    const { handler } = makeHandler();
    const result = await handler(fakeEvent('GET /x/ok', staffClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({ userId: STAFF_ID });
    expect(result.headers?.['cache-control']).toBe('no-store');
  });

  it.each([
    ['no authorizer', undefined],
    ['an ID token', memberClaims({ token_use: 'id' })],
  ])('answers 401 for %s', async (_name, claims) => {
    const { handler } = makeHandler();
    const result = await handler(fakeEvent('GET /x/ok', claims));
    expect(result.statusCode).toBe(401);
    expect(bodyOf(result)).toStrictEqual({ error: 'UNAUTHORIZED' });
  });

  it('answers 403 when the caller is not in the required group', async () => {
    const { handler } = makeHandler('staff');
    const result = await handler(fakeEvent('GET /x/ok', memberClaims()));
    expect(result.statusCode).toBe(403);
    expect(bodyOf(result)).toStrictEqual({ error: 'FORBIDDEN' });
  });

  it('lets a staff member in when the group is required', async () => {
    const { handler } = makeHandler('staff');
    const result = await handler(fakeEvent('GET /x/ok', staffClaims()));
    expect(result.statusCode).toBe(200);
  });

  it('does not accept a group that only contains the word', async () => {
    const { handler } = makeHandler('staff');
    const claims = memberClaims({ 'cognito:groups': '[staffing]' });
    const result = await handler(fakeEvent('GET /x/ok', claims));
    expect(result.statusCode).toBe(403);
  });

  it('answers 404 for a route it does not know', async () => {
    const { handler } = makeHandler();
    const result = await handler(fakeEvent('GET /x/nope', memberClaims()));
    expect(result.statusCode).toBe(404);
    expect(bodyOf(result)).toStrictEqual({ error: 'NOT_FOUND' });
  });

  it('answers 500 with only a code when a route crashes, and logs it cleaned', async () => {
    const { handler, lines } = makeHandler();
    const result = await handler(fakeEvent('GET /x/crash', memberClaims()));

    expect(result.statusCode).toBe(500);
    expect(result.body).toBe('{"error":"SERVER_ERROR"}'); // no message, no stack

    const errorLine = JSON.parse(lines.at(-1) ?? '{}');
    expect(errorLine).toMatchObject({
      level: 'ERROR',
      fn: 'test-api',
      requestId: 'req-test-1',
      route: 'GET /x/crash',
      errorMessage: 'database said no for [email]',
    });
    expect(lines.join('\n')).not.toContain('@');
  });
});
