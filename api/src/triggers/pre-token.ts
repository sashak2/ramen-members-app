import {
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreTokenGenerationV2TriggerEvent } from 'aws-lambda';
import { ulid } from 'ulid';
import { createLogger } from '../lib/log';

// Cognito runs this function every time it creates tokens (sign-in and refresh).
// 1. If the user has no custom:userId yet, it makes one (a ULID) and saves it on the user.
// 2. It adds the id to the access token as the "userId" claim, so the API can read it.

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

  event.response = {
    claimsAndScopeOverrideDetails: {
      accessTokenGeneration: { claimsToAddOrOverride: { userId } },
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
