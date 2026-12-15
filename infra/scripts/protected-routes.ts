// The routes the smoke test calls WITHOUT a token after every deploy; each
// must answer 401 (M4.6). Its own file (M10.3), so an infra test can check
// that every signed-in route of the API is on this list: a new route that
// was forgotten here would otherwise never be smoke-tested.
export const PROTECTED_ROUTES: readonly (readonly [string, string])[] = [
  ['GET', 'me/card'],
  ['GET', 'me/qr'],
  ['GET', 'staff/me'],
  ['POST', 'staff/scan'],
  ['POST', 'staff/stamp'],
];
