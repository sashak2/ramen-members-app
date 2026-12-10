import { describe, expect, it } from 'vitest';
import { readCaller } from '../../src/lib/caller';
import { MEMBER_ID, memberClaims } from './fake-event';

describe('readCaller', () => {
  it('reads a member from an access token', () => {
    expect(readCaller(memberClaims())).toStrictEqual({
      userId: MEMBER_ID,
      groups: [],
    });
  });

  it.each([
    ['one group as text', '[staff]', ['staff']],
    ['two groups as text', '[staff admin]', ['staff', 'admin']],
    ['a real list', ['staff', 'admin'], ['staff', 'admin']],
    ['comma-separated', '[staff, admin]', ['staff', 'admin']],
    ['empty text', '[]', []],
  ])('reads groups: %s', (_name, groups, expected) => {
    const caller = readCaller(memberClaims({ 'cognito:groups': groups }));
    expect(caller?.groups).toStrictEqual(expected);
  });

  it.each([
    ['no claims (no authorizer)', undefined],
    ['an ID token', memberClaims({ token_use: 'id' })],
    ['no token_use', { userId: MEMBER_ID }],
    ['no userId (token from before step 12)', { token_use: 'access' }],
    ['userId not a ULID', memberClaims({ userId: 'not-a-ulid' })],
    ['userId a number', memberClaims({ userId: 42 })],
  ])('rejects %s', (_name, claims) => {
    expect(readCaller(claims)).toBeNull();
  });
});
