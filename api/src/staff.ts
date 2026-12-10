// The staff API: routes under /staff, only for the Cognito "staff" group.
// Scan (M9), stamp (M10), reward (M11) and Undo (M12) come later.
import { createApiHandler } from './lib/handler';
import { json } from './lib/http';

export const handler = createApiHandler({
  fn: 'staff-api',
  requireGroup: 'staff',
  routes: {
    // Plumbing check: answers only if the caller is in the staff group.
    'GET /staff/ping': async ({ caller }) =>
      json(200, { ok: true, userId: caller.userId, staff: true }),
  },
});
