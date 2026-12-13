// Calls to our own API: GET /me/card (M6.3) and GET /me/qr (M7.3).
import { SignInError } from './auth/sign-in';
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
 * True when the sign-in has ended: no token any more (Amplify's refresh token
 * ran out after 30 days), or the API says 401. Used by the card and the QR.
 */
export function isSessionEnded(error: unknown): boolean {
  return (
    (error instanceof SignInError && error.code === 'SIGNED_OUT') ||
    (error instanceof ApiError && error.status === 401)
  );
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

/**
 * What the app needs from GET /me/qr (M7). The answer also has `expiresAt`,
 * but the app doesn't use it: it's the SERVER's clock, and a phone's clock
 * can be minutes off. The app only counts seconds from when it received the
 * code (see QrPanel). The staff scan checks the real expiry.
 */
export interface MemberQr {
  /** The signed text to draw as a QR code ("rq1.…"). */
  token: string;
  /** Ask for a new code after this many seconds (half its life). */
  refreshSeconds: number;
}

// Our token format (api/src/lib/qr-token.ts), loosely: the API is the one
// that checks it properly. This only stops the app drawing junk.
const QR_TOKEN = /^rq1\.[A-Za-z0-9._-]{1,196}$/;

/** GET /me/qr: a new signed QR code for the signed-in member. */
export async function getMyQr(
  config: WebAppConfig,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<MemberQr> {
  const response = await fetchFn(`${config.apiUrl}me/qr`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ApiError(response.status);
  }
  return parseQr(await response.json());
}

/** Checks GET /me/qr's answer; the error names fields only, never the token. */
export function parseQr(body: unknown): MemberQr {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;
  const problems: string[] = [];
  const token = typeof b.token === 'string' ? b.token : '';
  if (!QR_TOKEN.test(token)) problems.push('token');
  const refresh = b.refreshSeconds;
  // 1 to 150 seconds (the API allows qrSeconds up to 300).
  const refreshOk =
    typeof refresh === 'number' &&
    Number.isInteger(refresh) &&
    refresh >= 1 &&
    refresh <= 150;
  if (!refreshOk) problems.push('refreshSeconds');
  if (problems.length > 0) {
    throw new Error(`GET /me/qr answered bad fields: ${problems.join(', ')}`);
  }
  return { token, refreshSeconds: refresh as number };
}
