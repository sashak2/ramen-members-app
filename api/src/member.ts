// The member API: routes under /me, for any signed-in member.
// Read-only (MVP plan): GET /me/card (M6); GET /me/qr comes in M7.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { cardView } from './domain/card-view';
import { localDate } from './domain/local-date';
import { createApiHandler, type Route } from './lib/handler';
import { json } from './lib/http';
import {
  appTableName,
  createAppStore,
  dynamoGetItem,
  dynamoQuery,
  type AppStore,
} from './lib/store';

/**
 * The routes, given a way to get the store and the clock. Tests pass a fake
 * store and a fixed time; the real handler below passes DynamoDB and the
 * real clock (`now` has a default, so the handler doesn't need to pass it).
 */
export function memberRoutes(
  getStore: () => AppStore,
  now: () => Date = () => new Date(),
): Record<string, Route> {
  return {
    // Plumbing check (M4.2 + M4.5), still used by the temporary signed-in
    // screen from M5.3. Removed when the card screen replaces it (M6.3).
    'GET /me/ping': async ({ caller }) => {
      const config = await getStore().getShopConfig();
      return json(200, {
        ok: true,
        userId: caller.userId,
        toppingAt: config.toppingAt,
        ramenAt: config.ramenAt,
      });
    },

    // The member's own card, for screens 2a–2f. The user id comes only from
    // the checked access token, so a member can never ask for another card.
    'GET /me/card': async ({ caller, log }) => {
      const store = getStore();
      // Promise.all runs both reads at the same time and waits for both.
      // The [a, b] on the left "destructures" the two results into names.
      const [config, card] = await Promise.all([
        store.getShopConfig(),
        store.getCard(caller.userId),
      ]);
      // The member isn't at a branch, so "today" uses the shop's default
      // time zone (all branches are in BC).
      const today = localDate(now(), config.defaultTimeZone);
      const view = cardView(card, today, config);
      // Numbers and true / false only: no email, no token (safe logger rules).
      log.info('card read', {
        hasCard: card !== null,
        stamps: view.stamps,
        wasReset: view.wasReset !== null,
      });
      return json(200, view);
    },
  };
}

// The real store, made on first use and then reused by later requests in the
// same Lambda container. `??=` means "set it only if it's still undefined".
// (Made lazily, not when the file loads, so tests can import this file
// without APP_TABLE being set.) One DynamoDB client serves both adapters.
let store: AppStore | undefined;
const realStore = (): AppStore => {
  if (!store) {
    const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    store = createAppStore(
      appTableName(),
      dynamoGetItem(client),
      dynamoQuery(client),
    );
  }
  return store;
};

export const handler = createApiHandler({
  fn: 'member-api',
  routes: memberRoutes(realStore),
});
