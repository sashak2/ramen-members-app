import {
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreTokenGenerationV2TriggerEvent } from 'aws-lambda';
import { ulid } from 'ulid';
import { createLogger } from '../lib/log';
import { scopesForGroups } from '../lib/scopes';

// Cognito runs this function every time it creates tokens (sign-in and refresh).
// 1. If the user has no custom:userId yet, it makes one (a ULID) and saves it on the user.
// 2. It adds the id to the access token as the "userId" claim, so the API can read it.
// 3. It adds a scope for each group (staff → "ramen/staff"), so API Gateway
//    can check the group itself (M4.3). Groups are read on every sign-in and
//    refresh, so removing someone from "staff" takes effect within 1 hour
//    (the access token's lifetime).

// The safe logger removes emails and tokens from every line (privacy plan).
const log = createLogger({ fn: 'pre-token' });

/** Saves a new user id on a Cognito user. Passed in, so tests can use a fake one. */
export type SaveUserId = (
  userPoolId: string,
  userName: string,
  userId: string,
) => Promise<void>;

export async function addUserId(
  event: PreTokenGenerationV2TriggerEvent,
  saveUserId: SaveUserId,
  newId: () => string = ulid,
): Promise<PreTokenGenerationV2TriggerEvent> {
  let userId = event.request.userAttributes['custom:userId'];

  if (!userId) {
    userId = newId();
    await saveUserId(event.userPoolId, event.userName, userId);
    log.info('userId created', { triggerSource: event.triggerSource });
  }

  // The groups the user is in right now (an empty list for members).
  const groups = event.request.groupConfiguration?.groupsToOverride ?? [];
  const scopes = scopesForGroups(groups);

  event.response = {
    claimsAndScopeOverrideDetails: {
      accessTokenGeneration: {
        claimsToAddOrOverride: { userId },
        // Spread a {...} only when there is something to add, so a member's
        // response has no scopesToAdd field at all.
        ...(scopes.length > 0 ? { scopesToAdd: scopes } : {}),
      },
    },
  };
  return event;
}

const cognito = new CognitoIdentityProviderClient({});

const saveWithCognito: SaveUserId = async (userPoolId, userName, userId) => {
  await cognito.send(
    new AdminUpdateUserAttributesCommand({
      UserPoolId: userPoolId,
      Username: userName,
      UserAttributes: [{ Name: 'custom:userId', Value: userId }],
    }),
  );
};

export const handler = (event: PreTokenGenerationV2TriggerEvent) =>
  addUserId(event, saveWithCognito);
