// Calls to our own API: GET /me/card (M6.3), GET /me/qr (M7.3),
// GET /staff/me (M8.3) and POST /staff/scan (M9.3).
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

/**
 * A failed API call. "status" is the HTTP status (401, 500…); "code" is our
 * API's error code from the body (e.g. NO_STAFF_PROFILE, M8.3), if it sent
 * one. API Gateway's own answers ({"message":"Forbidden"}) have no code.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(`API answered HTTP ${status}${code ? ` ${code}` : ''}`);
    this.name = 'ApiError';
  }
}

// Our API's error codes are short capital words (api/src/lib/http.ts).
const ERROR_CODE = /^[A-Z_]{1,40}$/;

/** The ApiError for a failed answer, with our error code if the body has one. */
async function apiErrorFrom(response: Response): Promise<ApiError> {
  let code: string | undefined;
  try {
    const body: unknown = await response.json();
    const value = (body as { error?: unknown } | null)?.error;
    if (typeof value === 'string' && ERROR_CODE.test(value)) code = value;
  } catch {
    // Not JSON (or no body): no code.
  }
  return new ApiError(response.status, code);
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

/** One branch the tablet may use (GET /staff/me, M8.2). */
export interface StaffBranch {
  branchId: string;
  name: string;
  timeZone: string;
}

/** What GET /staff/me answers: the same shape as StaffMe in api/src/staff.ts. */
export interface StaffMe {
  displayName: string;
  branches: StaffBranch[];
}

/**
 * GET /staff/me: who is signed in on the tablet and their open branches.
 * Errors: 403 without a code = not in the staff group (API Gateway);
 * 403 NO_STAFF_PROFILE = in the group but not set up by add-staff.
 */
export async function getStaffMe(
  config: WebAppConfig,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<StaffMe> {
  const response = await fetchFn(`${config.apiUrl}staff/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw await apiErrorFrom(response);
  }
  return parseStaffMe(await response.json());
}

// Same rule as the API's branch codes (api/src/lib/keys.ts).
const BRANCH_ID = /^[a-z0-9-]{1,20}$/;

/** Checks GET /staff/me's answer; the error names fields only. */
export function parseStaffMe(body: unknown): StaffMe {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;
  const problems: string[] = [];
  const name = b.displayName;
  const nameOk = typeof name === 'string' && name !== '' && name.length <= 20;
  if (!nameOk) problems.push('displayName');

  const branches: StaffBranch[] = [];
  if (!Array.isArray(b.branches) || b.branches.length > 20) {
    problems.push('branches');
  } else {
    for (const item of b.branches as unknown[]) {
      const branch = (
        typeof item === 'object' && item !== null ? item : {}
      ) as Record<string, unknown>;
      const { branchId, name: branchName, timeZone } = branch;
      if (
        typeof branchId === 'string' &&
        BRANCH_ID.test(branchId) &&
        typeof branchName === 'string' &&
        branchName !== '' &&
        typeof timeZone === 'string' &&
        timeZone !== ''
      ) {
        branches.push({ branchId, name: branchName, timeZone });
      } else {
        problems.push('branches');
        break;
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `GET /staff/me answered bad fields: ${problems.join(', ')}`,
    );
  }
  return { displayName: name as string, branches };
}

/**
 * What POST /staff/scan answers (M9): the member's card as the staff screen
 * shows it (screen 5). The same shape as StaffCardView in
 * api/src/domain/staff-card-view.ts: no email, no member id.
 */
export interface StaffCard {
  /** The branch's date today. */
  today: string;
  label: string;
  stamps: number;
  toppingAt: number;
  ramenAt: number;
  topping: RewardState;
  ramen: RewardState;
  toppingEndsWithCard: boolean;
  visitedToday: boolean;
  freeRamenToday: boolean;
  lastVisitOn: string | null;
  wasReset: boolean;
  /**
   * Today's visit, for 5b "This card got a stamp at 12:41 (by Ken)"
   * (M10.4). null = no visit today, or the scan answer had no details. The
   * stamp answer has none: the screen knows that stamp was just added.
   */
  visit: StaffVisit | null;
}

/** When and by whom today's visit was (M10.4). */
export interface StaffVisit {
  /** The branch's clock time, 'HH:MM'. */
  time: string;
  /** First name of who gave it; null if unknown. */
  staffName: string | null;
  /** The person signed in on this tablet gave it. */
  byYou: boolean;
}

/** POST /staff/scan's answer: the card plus the scan id for Add stamp (M10.4). */
export type ScannedCard = StaffCard & {
  /** The scanned code's random token id (16 characters, not the member id). */
  scanId: string;
};

/** What the tablet sends: the text read from the QR code + its branch. */
export interface ScanRequest {
  token: string;
  branchId: string;
}

/**
 * POST /staff/scan: the server checks the code (signature, expiry, used
 * once) and the tablet's branch, then answers the member's card. Refusals
 * come back as ApiError with our code: QR_EXPIRED, QR_ALREADY_USED,
 * NOT_A_MEMBER_CARD (422 / 409), NOT_YOUR_BRANCH, NO_STAFF_PROFILE (403).
 */
export async function scanMemberQr(
  config: WebAppConfig,
  accessToken: string,
  request: ScanRequest,
  fetchFn: typeof fetch = fetch,
): Promise<ScannedCard> {
  const response = await fetchFn(`${config.apiUrl}staff/scan`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    // Only the two fields the server reads, never more.
    body: JSON.stringify({ token: request.token, branchId: request.branchId }),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw await apiErrorFrom(response);
  }
  const body: unknown = await response.json();
  const card = parseStaffCard(body);
  const scanId = (body as { scanId?: unknown }).scanId;
  if (typeof scanId !== 'string' || !SCAN_ID.test(scanId)) {
    throw new Error('POST /staff/scan answered bad fields: scanId');
  }
  return { ...card, scanId };
}

// A QR token id: 16 base64url characters (api/src/lib/keys.ts).
const SCAN_ID = /^[A-Za-z0-9_-]{16}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What Add stamp sends (M10.4). No member id: the server finds it by the scan. */
export interface StampRequest {
  scanId: string;
  branchId: string;
  /** Made ONCE per tap (newStampId) and sent again on Try again. */
  stampId: string;
}

/** POST /staff/stamp's answer: the card after the stamp + any reward it unlocked. */
export interface StampAnswer {
  card: StaffCard;
  unlocked: 'TOPPING' | 'RAMEN' | null;
}

/**
 * POST /staff/stamp (M10.3/M10.4): adds today's stamp in one transaction.
 * Refusals come back as ApiError: SCAN_EXPIRED (422), ALREADY_VISITED_TODAY,
 * CARD_FULL (409), NOT_YOUR_BRANCH, NO_STAFF_PROFILE (403). Sending the same
 * stampId again is safe: the server answers "added" without a 2nd stamp.
 */
export async function addStamp(
  config: WebAppConfig,
  accessToken: string,
  request: StampRequest,
  fetchFn: typeof fetch = fetch,
): Promise<StampAnswer> {
  const response = await fetchFn(`${config.apiUrl}staff/stamp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    // Only the three fields the server reads.
    body: JSON.stringify({
      scanId: request.scanId,
      branchId: request.branchId,
      stampId: request.stampId,
    }),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw await apiErrorFrom(response);
  }
  return parseStampAnswer(await response.json());
}

/** Checks POST /staff/stamp's answer; the error names fields only. */
export function parseStampAnswer(body: unknown): StampAnswer {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;
  const { unlocked } = b;
  if (unlocked !== null && unlocked !== 'TOPPING' && unlocked !== 'RAMEN') {
    throw new Error('POST /staff/stamp answered bad fields: unlocked');
  }
  return { card: parseStaffCard(b.card, 'POST /staff/stamp'), unlocked };
}

/** Checks a staff card (from the scan or the stamp); the error names fields only. */
export function parseStaffCard(
  body: unknown,
  route = 'POST /staff/scan',
): StaffCard {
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
  const date = (name: string): string => {
    const v = b[name];
    if (typeof v === 'string' && DATE.test(v)) return v;
    problems.push(name);
    return '';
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
  const label = b.label;
  if (typeof label !== 'string' || label === '') problems.push('label');

  const card: StaffCard = {
    today: date('today'),
    label: typeof label === 'string' ? label : '',
    stamps: whole('stamps', 0),
    toppingAt: whole('toppingAt', 1),
    ramenAt: whole('ramenAt', 1),
    topping: reward('topping'),
    ramen: reward('ramen'),
    toppingEndsWithCard: yesNo('toppingEndsWithCard'),
    visitedToday: yesNo('visitedToday'),
    freeRamenToday: yesNo('freeRamenToday'),
    lastVisitOn: b.lastVisitOn === null ? null : date('lastVisitOn'),
    wasReset: yesNo('wasReset'),
    visit: parseVisit(b.visit, problems),
  };
  if (card.stamps > card.ramenAt) problems.push('stamps');
  if (problems.length > 0) {
    // Field NAMES only: the values are the member's data.
    throw new Error(`${route} answered bad fields: ${problems.join(', ')}`);
  }
  return card;
}

/** The scan's `visit` (M10.4): missing or null = none. */
function parseVisit(value: unknown, problems: string[]): StaffVisit | null {
  if (value === undefined || value === null) return null;
  const v = (typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const { time, staffName, byYou } = v;
  if (
    typeof time === 'string' &&
    TIME.test(time) &&
    (staffName === null ||
      (typeof staffName === 'string' && staffName !== '')) &&
    typeof byYou === 'boolean'
  ) {
    return { time, staffName, byYou };
  }
  problems.push('visit');
  return null;
}
