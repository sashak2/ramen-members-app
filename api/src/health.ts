import type { APIGatewayProxyResultV2 } from 'aws-lambda';
import { localDate } from './domain/local-date';

// GET /health: a tiny "are you alive?" check for the smoke test.
// It reads no data and logs nothing (privacy plan: no logs we don't need).
// Lambda passes the request as an argument, but we don't need it here.
//
// M4.6: it also reports whether Lambda's Node.js knows BC's new time rule.
// BC stopped changing clocks after 2026-03-08 and is UTC-7 all year
// (time zone data 2026b+). AWS updates the nodejs24.x runtime, not us, so
// the smoke test checks it after every deploy: with old data, "today" at a
// branch would be wrong for an hour every night in winter.

// 07:30 UTC on 2026-12-01 is 00:30 on Dec 1 in BC with the new rule (UTC-7),
// but 23:30 on Nov 30 with old data (UTC-8).
const CHECK_AT = new Date('2026-12-01T07:30:00Z');

/** True if this Node.js has BC's permanent UTC-7. The zone can be changed for tests. */
export function hasBcPermanentTime(timeZone = 'America/Vancouver'): boolean {
  return localDate(CHECK_AT, timeZone) === '2026-12-01';
}

export async function handler(): Promise<APIGatewayProxyResultV2> {
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      status: 'ok',
      stage: process.env.STAGE ?? 'unknown',
      // The time zone data version, e.g. "2026f" (shown in the smoke test log).
      tzData: process.versions.tz,
      bcPermanentTime: hasBcPermanentTime(),
    }),
  };
}
