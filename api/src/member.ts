// The member API: routes under /me, for any signed-in member.
// Read-only (MVP plan): GET /me/card comes in M6, GET /me/qr in M7.
import { createApiHandler, type Route } from './lib/handler';
import { json } from './lib/http';
import {
  appTableName,
  createAppStore,
  dynamoGetItem,
  type AppStore,
} from './lib/store';

/**
 * The routes, given a way to get the store. Tests pass a fake store;
 * the real handler below passes the DynamoDB one.
 */
export function memberRoutes(getStore: () => AppStore): Record<string, Route> {
  return {
    // Plumbing check (M4.2 + M4.5): the token was read, AND the function can
    // read the seeded CONFIG item (table name, permission, seed and checks
    // all work). Answers only the caller's own id and two public reward rules.
    'GET /me/ping': async ({ caller }) => {
      const config = await getStore().getShopConfig();
      return json(200, {
        ok: true,
        userId: caller.userId,
        toppingAt: config.toppingAt,
        ramenAt: config.ramenAt,
      });
    },
  };
}

// The real store, made on first use and then reused by later requests in the
// same Lambda container. `??=` means "set it only if it's still undefined".
// (Made lazily, not when the file loads, so tests can import this file
// without APP_TABLE being set.)
let store: AppStore | undefined;
const realStore = (): AppStore =>
  (store ??= createAppStore(appTableName(), dynamoGetItem()));

export const handler = createApiHandler({
  fn: 'member-api',
  routes: memberRoutes(realStore),
});
