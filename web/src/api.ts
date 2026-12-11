// Calls to our own API (M5.3: only GET /me/ping; M6 adds GET /me/card).
import type { WebAppConfig } from './config';

/** What GET /me/ping answers (M4.2 + M4.5). */
export interface Ping {
  userId: string;
  toppingAt: number;
  ramenAt: number;
}

/** A failed API call. "status" is the HTTP status (401, 500…). */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API answered HTTP ${status}`);
    this.name = 'ApiError';
  }
}

/**
 * GET /me/ping with the member's access token. API Gateway checks the token
 * (401 without a good one); our function answers the member's own userId.
 */
export async function pingMe(
  config: WebAppConfig,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<Ping> {
  const response = await fetchFn(`${config.apiUrl}me/ping`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ApiError(response.status);
  }
  const body = (await response.json()) as Partial<Ping>;
  if (
    typeof body.userId !== 'string' ||
    typeof body.toppingAt !== 'number' ||
    typeof body.ramenAt !== 'number'
  ) {
    throw new Error('GET /me/ping answered an unexpected shape');
  }
  return {
    userId: body.userId,
    toppingAt: body.toppingAt,
    ramenAt: body.ramenAt,
  };
}
