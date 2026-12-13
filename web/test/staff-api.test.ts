// GET /staff/me in the web app's API client (M8.3).
import { describe, expect, it, vi } from 'vitest';
import { ApiError, getStaffMe, parseStaffMe } from '../src/api';
import type { WebAppConfig } from '../src/config';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

const ME = {
  displayName: 'Aki',
  branches: [
    { branchId: 'br1', name: 'Branch 1', timeZone: 'America/Vancouver' },
    { branchId: 'br2', name: 'Branch 2', timeZone: 'America/Vancouver' },
  ],
};

function answer(status: number, body: string) {
  return vi.fn(async () => new Response(body, { status }));
}

describe('getStaffMe', () => {
  it('calls GET /staff/me with the access token', async () => {
    const fetchFn = answer(200, JSON.stringify(ME));
    await expect(getStaffMe(CONFIG, 'token-1', fetchFn)).resolves.toStrictEqual(
      ME,
    );
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/staff/me', {
      headers: { authorization: 'Bearer token-1' },
      cache: 'no-store',
    });
  });

  it.each<[string, number, string, string | undefined]>([
    ['our error code', 403, '{"error":"NO_STAFF_PROFILE"}', 'NO_STAFF_PROFILE'],
    [
      "API Gateway's own 403 (no code)",
      403,
      '{"message":"Forbidden"}',
      undefined,
    ],
    ['401', 401, '{"message":"Unauthorized"}', undefined],
    ['not JSON', 502, '<html>Bad gateway</html>', undefined],
    ['a code that is not ours', 500, '{"error":"x y"}', undefined],
  ])(
    'a refusal with %s → ApiError(status, code)',
    async (_, status, body, code) => {
      const error = await getStaffMe(CONFIG, 't', answer(status, body)).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, code });
    },
  );

  it('the error message has the status and code only', () => {
    expect(new ApiError(403, 'NO_STAFF_PROFILE').message).toBe(
      'API answered HTTP 403 NO_STAFF_PROFILE',
    );
    expect(new ApiError(401).message).toBe('API answered HTTP 401');
  });
});

describe('parseStaffMe', () => {
  it('keeps only the known fields', () => {
    const body = {
      ...ME,
      extra: 1,
      branches: [{ ...ME.branches[0], active: true }],
    };
    expect(parseStaffMe(body)).toStrictEqual({
      displayName: 'Aki',
      branches: [ME.branches[0]],
    });
  });

  it('accepts no branches (the screen says "ask the manager")', () => {
    expect(
      parseStaffMe({ displayName: 'Aki', branches: [] }).branches,
    ).toStrictEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['not an object', 'x', 'displayName, branches'],
    ['no name', { branches: [] }, 'displayName'],
    [
      'a long name',
      { displayName: 'A'.repeat(21), branches: [] },
      'displayName',
    ],
    ['branches missing', { displayName: 'Aki' }, 'branches'],
    [
      '21 branches',
      { displayName: 'Aki', branches: Array(21).fill(ME.branches[0]) },
      'branches',
    ],
    [
      'a bad branch code',
      {
        displayName: 'Aki',
        branches: [{ ...ME.branches[0], branchId: 'BR1' }],
      },
      'branches',
    ],
    [
      'a branch without a name',
      { displayName: 'Aki', branches: [{ ...ME.branches[0], name: '' }] },
      'branches',
    ],
    [
      'a branch without a time zone',
      { displayName: 'Aki', branches: [{ branchId: 'br1', name: 'B' }] },
      'branches',
    ],
  ])('refuses %s (field names only in the error)', (_, body, fields) => {
    expect(() => parseStaffMe(body)).toThrow(
      `GET /staff/me answered bad fields: ${fields}`,
    );
  });
});
