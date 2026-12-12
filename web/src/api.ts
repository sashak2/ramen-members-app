// Calls to our own API. Since M6.3: GET /me/card (GET /me/ping is gone).
import type { WebAppConfig } from './config';

/** A reward's state today (worked out by the API with the M3 rules). */
export type RewardState = 'NOT_UNLOCKED' | 'NEXT_VISIT' | 'READY' | 'USED';
export type RewardKind = 'TOPPING' | 'RAMEN';

/**
 * What GET /me/card answers: the same shape as CardView in
 * api/src/domain/card-view.ts. The web app can't import api code, so the
 * type is written again here, and parseCard checks it at run time: if the
 * two ever disagree, the app shows "Something went wrong" instead of wrong
 * stamps.
 */
export interface MemberCard {
  today: string;
  cardNo: number;
  label: string;
  stamps: number;
  toppingAt: number;
  ramenAt: number;
  cardInactiveDays: number;
  resetWarningDays: number;
  topping: RewardState;
  ramen: RewardState;
  toppingEndsWithCard: boolean;
  newCardToday: boolean;
  resetsOn: string | null;
  wasReset: { stamps: number; rewards: RewardKind[] } | null;
}

/** A failed API call. "status" is the HTTP status (401, 500…). */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API answered HTTP ${status}`);
    this.name = 'ApiError';
  }
}

/**
 * GET /me/card with the member's access token. API Gateway checks the token
 * (401 without a good one); our function answers the member's own card.
 */
export async function getMyCard(
  config: WebAppConfig,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<MemberCard> {
  const response = await fetchFn(`${config.apiUrl}me/card`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ApiError(response.status);
  }
  return parseCard(await response.json());
}

const REWARD_STATES: readonly RewardState[] = [
  'NOT_UNLOCKED',
  'NEXT_VISIT',
  'READY',
  'USED',
];
const REWARD_KINDS: readonly RewardKind[] = ['TOPPING', 'RAMEN'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks the answer field by field and returns a clean copy (only the known
 * fields). `body: unknown`: we don't trust the network, so TypeScript makes
 * us check before we use it.
 */
export function parseCard(body: unknown): MemberCard {
  // `as Record<string, unknown>` lets us read fields by name; every field is
  // still `unknown` until it's checked below.
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;
  const problems: string[] = [];
  const whole = (name: string, min: number): number => {
    const v = b[name];
    if (typeof v === 'number' && Number.isInteger(v) && v >= min) return v;
    problems.push(name);
    return min;
  };
  const text = (name: string): string => {
    const v = b[name];
    if (typeof v === 'string' && v !== '') return v;
    problems.push(name);
    return '';
  };
  const date = (name: string): string => {
    const v = text(name);
    if (v && !DATE.test(v)) problems.push(name);
    return v;
  };
  const yesNo = (name: string): boolean => {
    if (typeof b[name] === 'boolean') return b[name];
    problems.push(name);
    return false;
  };
  const reward = (name: string): RewardState => {
    const v = b[name];
    if (REWARD_STATES.includes(v as RewardState)) return v as RewardState;
    problems.push(name);
    return 'NOT_UNLOCKED';
  };

  const card: MemberCard = {
    today: date('today'),
    cardNo: whole('cardNo', 1),
    label: text('label'),
    stamps: whole('stamps', 0),
    toppingAt: whole('toppingAt', 1),
    ramenAt: whole('ramenAt', 1),
    cardInactiveDays: whole('cardInactiveDays', 1),
    resetWarningDays: whole('resetWarningDays', 1),
    topping: reward('topping'),
    ramen: reward('ramen'),
    toppingEndsWithCard: yesNo('toppingEndsWithCard'),
    newCardToday: yesNo('newCardToday'),
    resetsOn: b.resetsOn === null ? null : date('resetsOn'),
    wasReset: parseWasReset(b.wasReset, problems),
  };
  if (card.stamps > card.ramenAt) problems.push('stamps');
  if (problems.length > 0) {
    // Field NAMES only: the values are the member's data.
    throw new Error(`GET /me/card answered bad fields: ${problems.join(', ')}`);
  }
  return card;
}

function parseWasReset(
  value: unknown,
  problems: string[],
): MemberCard['wasReset'] {
  if (value === null) return null;
  const v = (typeof value === 'object' && value !== null ? value : {}) as {
    stamps?: unknown;
    rewards?: unknown;
  };
  const okStamps =
    typeof v.stamps === 'number' && Number.isInteger(v.stamps) && v.stamps >= 0;
  const okRewards =
    Array.isArray(v.rewards) &&
    v.rewards.every((r) => REWARD_KINDS.includes(r as RewardKind));
  if (!okStamps || !okRewards) {
    problems.push('wasReset');
    return null;
  }
  return { stamps: v.stamps as number, rewards: v.rewards as RewardKind[] };
}
