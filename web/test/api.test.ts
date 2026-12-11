import { describe, expect, it, vi } from 'vitest';
import { ApiError, pingMe } from '../src/api';
import { maskEmail } from '../src/auth/sign-in';
import type { WebAppConfig } from '../src/config';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

function answer(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('pingMe', () => {
  it('calls GET /me/ping with the access token as a Bearer token', async () => {
    const fetchFn = answer(200, {
      ok: true,
      userId: 'U1',
      toppingAt: 5,
      ramenAt: 10,
    });
    await expect(pingMe(CONFIG, 'token-123', fetchFn)).resolves.toStrictEqual({
      userId: 'U1',
      toppingAt: 5,
      ramenAt: 10,
    });
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/ping', {
      headers: { authorization: 'Bearer token-123' },
      cache: 'no-store',
    });
  });

  it('throws an ApiError with the status on 401', async () => {
    const error = await pingMe(
      CONFIG,
      't',
      answer(401, { message: 'Unauthorized' }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });

  it('refuses an answer without a userId', async () => {
    await expect(
      pingMe(CONFIG, 't', answer(200, { ok: true })),
    ).rejects.toThrow('unexpected shape');
  });
});

describe('maskEmail', () => {
  it.each([
    ['member@example.com', 'm•••@example.com'],
    ['me+member1@example.com', 'm•••@example.com'],
    ['a@b.ca', 'a•••@b.ca'],
    ['no-at-sign', '•••'],
    ['@example.com', '•••'],
  ])('%s → %s', (input, expected) => {
    expect(maskEmail(input)).toBe(expected);
  });
});
