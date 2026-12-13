// The member API: routes under /me, for any signed-in member.
// Read-only (MVP plan): GET /me/card (M6) and GET /me/qr (M7). Neither
// writes anything: a QR code's single use is recorded by the staff scan (M9).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { cardView } from './domain/card-view';
import { localDate } from './domain/local-date';
import { createApiHandler, type Route } from './lib/handler';
import { json } from './lib/http';
import {
  cachedQrKey,
  qrKeySecretArn,
  secretsManagerReader,
} from './lib/qr-key';
import { createQrToken, type QrKey } from './lib/qr-token';
import {
  appTableName,
  createAppStore,
  dynamoGetItem,
  dynamoQuery,
  type AppStore,
} from './lib/store';

/** What GET /me/qr answers. */
export interface QrAnswer {
  /** The text to show as a QR code. */
  token: string;
  /** When it stops working (ISO time, from the server's clock). */
  expiresAt: string;
  /** When the app should ask for a new one: half of qrSeconds. */
  refreshSeconds: number;
}

/**
 * The routes, given a way to get the store, the clock and the QR key. Tests
 * pass fakes; the real handler below passes DynamoDB, the real clock and
 * Secrets Manager (the last two have defaults, so it doesn't pass them).
 */
export function memberRoutes(
  getStore: () => AppStore,
  now: () => Date = () => new Date(),
  getQrKey: () => Promise<QrKey> = realQrKey,
): Record<string, Route> {
  return {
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

    // A new signed QR token for the Card tab (M7). The member id comes only
    // from the checked access token, so nobody can get another member's code.
    // The expiry uses the SERVER's clock: a phone with a wrong clock can't
    // make its code last longer.
    'GET /me/qr': async ({ caller, log }) => {
      const [config, key] = await Promise.all([
        getStore().getShopConfig(),
        getQrKey(),
      ]);
      const issued = createQrToken(caller.userId, key, now(), config.qrSeconds);
      // Never the token or its id (safe logger rules; it would hide them anyway).
      log.info('qr issued', { validSeconds: config.qrSeconds });
      const answer: QrAnswer = {
        token: issued.token,
        expiresAt: issued.expiresAt.toISOString(),
        // Refreshing at half time means the code on screen always has at
        // least half its life left when staff scan it.
        refreshSeconds: Math.max(1, Math.floor(config.qrSeconds / 2)),
      };
      return json(200, answer);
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

// The real QR key, read from Secrets Manager on first use (and then kept for
// 5 minutes, see qr-key.ts). A function, not a value, so the ARN is read only
// when a request needs the key (tests don't set QR_KEY_SECRET_ARN).
// `async`: a missing setting then becomes a rejected Promise (500), never an
// error thrown while the card read is already running.
let qrKey: (() => Promise<QrKey>) | undefined;
async function realQrKey(): Promise<QrKey> {
  qrKey ??= cachedQrKey(
    qrKeySecretArn(),
    secretsManagerReader(new SecretsManagerClient({})),
  );
  return qrKey();
}

export const handler = createApiHandler({
  fn: 'member-api',
  routes: memberRoutes(realStore),
});
