// The member API: routes under /me, for any signed-in member.
// Read-only (MVP plan): GET /me/card comes in M6, GET /me/qr in M7.
import { createApiHandler } from './lib/handler';
import { json } from './lib/http';

export const handler = createApiHandler({
  fn: 'member-api',
  routes: {
    // Plumbing check: proves the token reached the function and was read.
    // It answers only the caller's own id, which their token already holds.
    'GET /me/ping': async ({ caller }) =>
      json(200, { ok: true, userId: caller.userId }),
  },
});
