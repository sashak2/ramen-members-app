import type { PreTokenGenerationV2TriggerEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { addUserId } from '../src/triggers/pre-token';

// A small fake Cognito event with only the fields our code uses.
function makeEvent(userAttributes: Record<string, string>, groups?: string[]) {
  return {
    userPoolId: 'ca-central-1_TEST',
    userName: 'user-123',
    triggerSource: 'TokenGeneration_Authentication',
    request: {
      userAttributes,
      // Cognito sends the user's groups here (left out = undefined).
      groupConfiguration: { groupsToOverride: groups },
    },
    response: {},
  } as unknown as PreTokenGenerationV2TriggerEvent;
}

function accessTokenOf(event: PreTokenGenerationV2TriggerEvent) {
  return event.response.claimsAndScopeOverrideDetails?.accessTokenGeneration;
}

function claimsOf(event: PreTokenGenerationV2TriggerEvent) {
  return event.response.claimsAndScopeOverrideDetails?.accessTokenGeneration
    ?.claimsToAddOrOverride;
}

describe('pre token generation trigger', () => {
  it('creates and saves a userId on first sign-in', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const result = await addUserId(
      makeEvent({ email: 'a@example.com' }),
      save,
      () => 'NEWID',
    );

    expect(save).toHaveBeenCalledWith('ca-central-1_TEST', 'user-123', 'NEWID');
    expect(claimsOf(result)).toEqual({ userId: 'NEWID' });
  });

  it('keeps an existing userId and does not save again', async () => {
    const save = vi.fn();
    const result = await addUserId(
      makeEvent({ 'custom:userId': 'OLDID' }),
      save,
      () => 'NEWID',
    );

    expect(save).not.toHaveBeenCalled();
    expect(claimsOf(result)).toEqual({ userId: 'OLDID' });
  });

  it('makes a ULID by default (26 characters)', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const result = await addUserId(makeEvent({}), save);
    expect(String(claimsOf(result)?.userId)).toMatch(
      /^[0-9A-HJKMNP-TV-Z]{26}$/,
    );
  });

  it('never logs the email', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await addUserId(
      makeEvent({ email: 'secret@example.com' }),
      vi.fn().mockResolvedValue(undefined),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret@example.com');
    log.mockRestore();
  });

  it.each([
    ['a staff member', ['staff'], ['ramen/staff']],
    ['staff in another group too', ['branch-x', 'staff'], ['ramen/staff']],
  ])('adds the staff scope for %s', async (_name, groups, scopes) => {
    const result = await addUserId(
      makeEvent({ 'custom:userId': 'OLDID' }, groups),
      vi.fn(),
    );
    expect(accessTokenOf(result)).toStrictEqual({
      claimsToAddOrOverride: { userId: 'OLDID' },
      scopesToAdd: scopes,
    });
  });

  it.each([
    ['a member (no groups)', []],
    ['no group information', undefined],
    ['a group without a scope', ['staffing']],
    ['an inherited object key', ['toString']],
  ])('adds no scope for %s', async (_name, groups) => {
    const result = await addUserId(
      makeEvent({ 'custom:userId': 'OLDID' }, groups),
      vi.fn(),
    );
    expect(accessTokenOf(result)).toStrictEqual({
      claimsToAddOrOverride: { userId: 'OLDID' },
    });
  });
});
