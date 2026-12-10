// The web app's settings (M5.1): which user pool and API to talk to.
// They exist only after a deploy (CDK creates the pool and the API), so they
// can't be built into the JavaScript. Instead CDK writes /config.json next to
// the app on every deploy, and the app downloads it when it starts.
// infra/ imports this file too (the type and the parser), so the CDK side,
// the smoke test and the app can never disagree about the shape.

/** The two copies of the app (same names as infra/lib/config.ts). */
export type Stage = 'dev' | 'prod';

/** What /config.json contains. Nothing in it is secret: it's all public ids. */
export interface WebAppConfig {
  stage: Stage;
  /** AWS region of the user pool, e.g. ca-central-1. */
  region: string;
  /** Cognito user pool id, e.g. ca-central-1_AbC123xyZ. */
  userPoolId: string;
  /** The web app's Cognito client id (a public id, not a secret). */
  userPoolClientId: string;
  /** The API's base address, always ending with "/". */
  apiUrl: string;
}

/** The address the app downloads its settings from. */
export const CONFIG_PATH = '/config.json';

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
// AWS's own patterns: pool id = region + "_" + letters/digits; client id = up to 128 word characters.
const USER_POOL_ID = /^([a-z]{2}(-[a-z]+)+-\d)_[0-9A-Za-z]+$/;
const CLIENT_ID = /^[\w+]{1,128}$/;

/**
 * Checks data that came from the network and returns it as a WebAppConfig.
 * Like parseShopConfig in the API: it lists ALL problems in one error,
 * so one look at the message tells you everything that is wrong.
 */
export function parseWebAppConfig(data: unknown): WebAppConfig {
  // "typeof null" is "object" in JavaScript, so null needs its own check.
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('Bad web config: not a JSON object');
  }
  // We know it's an object now; read its fields as unknown values to check them.
  const raw = data as Record<string, unknown>;
  const problems: string[] = [];

  const stage = raw.stage;
  if (stage !== 'dev' && stage !== 'prod') {
    problems.push('stage must be "dev" or "prod"');
  }

  const region = text(raw.region);
  if (!REGION.test(region)) {
    problems.push('region is not an AWS region');
  }

  const userPoolId = text(raw.userPoolId);
  const poolMatch = USER_POOL_ID.exec(userPoolId);
  if (!poolMatch) {
    problems.push('userPoolId is not a user pool id');
  } else if (poolMatch[1] !== region) {
    // A pool id starts with its region, so the two must agree.
    problems.push('userPoolId is not in the same region');
  }

  const userPoolClientId = text(raw.userPoolClientId);
  if (!CLIENT_ID.test(userPoolClientId)) {
    problems.push('userPoolClientId is not a client id');
  }

  const apiUrl = text(raw.apiUrl);
  if (!isHttpsBaseUrl(apiUrl)) {
    problems.push('apiUrl must be an https:// address ending with "/"');
  }

  if (problems.length > 0) {
    throw new Error(`Bad web config: ${problems.join('; ')}`);
  }
  // Every field passed its check, so these "as" are safe.
  return {
    stage: stage as Stage,
    region,
    userPoolId,
    userPoolClientId,
    apiUrl,
  };
}

/** The value if it is text, otherwise '' (which then fails its check). */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isHttpsBaseUrl(value: string): boolean {
  // URL.canParse checks the address without throwing an error.
  if (!URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return url.protocol === 'https:' && value.endsWith('/') && url.search === '';
}

/**
 * Downloads and checks /config.json. "fetchFn" is the fetch function to use:
 * the app passes nothing (the browser's fetch), tests pass a fake one.
 */
export async function loadWebAppConfig(
  fetchFn: typeof fetch = fetch,
): Promise<WebAppConfig> {
  // no-store: always ask the server, never a stale copy from the browser cache.
  const response = await fetchFn(CONFIG_PATH, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Could not load ${CONFIG_PATH}: HTTP ${response.status}`);
  }
  // A missing file still gets 200 from CloudFront (the single-page-app rule
  // answers unknown paths with index.html), so check that it really is JSON.
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('application/json')) {
    throw new Error(`${CONFIG_PATH} is not JSON (content-type: ${type})`);
  }
  return parseWebAppConfig(await response.json());
}
