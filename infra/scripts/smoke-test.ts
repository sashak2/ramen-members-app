// Smoke test (step 16): after a deploy, check that the app really answers.
// Checks: /health, 401 without a token (M4.6), index.html, /config.json (M5.1).
// Usage: npm run smoke -w @ramen/infra -- <outputs-file> <stack-name> <stage>
// Example (in infra/): npm run smoke -- cdk-outputs.json RamenApp-dev dev
// It needs no AWS access: it only reads the outputs file and calls public URLs.
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { parseWebAppConfig } from '../../web/src/config';
import { REGION } from '../lib/config';
import { PROTECTED_ROUTES } from './protected-routes';

const [outputsFile, stackName, stage] = process.argv.slice(2);
if (!outputsFile || !stackName || !stage) {
  console.error('Usage: smoke-test <outputs-file> <stack-name> <stage>');
  process.exit(2);
}

// Try a check up to 5 times, 5 seconds apart: a fresh deploy can need a
// moment before every edge server answers with the new version.
async function retry(name: string, check: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await check();
      console.log(`OK   ${name}`);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt === 5) {
        // "cause" keeps the original error attached, for debugging.
        throw new Error(`FAIL ${name}: ${message}`, { cause: error });
      }
      console.log(`...  ${name}: ${message} (attempt ${attempt} of 5)`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

// Same as fetch(), but gives up after 10 seconds and fails on a non-200 answer.
async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (response.status !== 200) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return response;
}

// The checks run inside an async function, so they can use "await".
async function main(): Promise<void> {
  // "cdk deploy --outputs-file" writes { "RamenApp-dev": { "ApiUrl": "...", ... } }.
  // Record<string, ...> is TypeScript for "an object with any text keys".
  const outputs = JSON.parse(await readFile(outputsFile, 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >;
  const stackOutputs = outputs[stackName];
  const apiUrl = stackOutputs?.ApiUrl; // ends with "/"
  const webUrl = stackOutputs?.WebUrl; // no "/" at the end
  const userPoolId = stackOutputs?.UserPoolId;
  const userPoolClientId = stackOutputs?.UserPoolClientId;
  if (!apiUrl || !webUrl || !userPoolId || !userPoolClientId) {
    throw new Error(
      `ApiUrl, WebUrl, UserPoolId or UserPoolClientId missing for ${stackName} in ${outputsFile}`,
    );
  }

  // 1. The API: GET /health must answer {"status":"ok","stage":"<stage>"}.
  //    M4.6: and Lambda's Node.js must know BC's permanent UTC-7 (tz 2026b+).
  await retry('GET /health', async () => {
    const body = (await (await get(`${apiUrl}health`)).json()) as {
      status?: string;
      stage?: string;
      tzData?: string;
      bcPermanentTime?: boolean;
    };
    if (body.status !== 'ok' || body.stage !== stage) {
      throw new Error(`unexpected body ${JSON.stringify(body)}`);
    }
    if (body.bcPermanentTime !== true) {
      throw new Error(
        `Lambda's time zone data (${body.tzData}) doesn't know BC's UTC-7 rule (needs 2026b+)`,
      );
    }
    console.log(`     Lambda time zone data: ${body.tzData}`);
  });

  // 2. The member and staff routes must refuse a call with no token (M4.2;
  //    me/card since M6.1, me/ping removed in M6.3, me/qr since M7.2,
  //    staff/me in place of staff/ping since M8.2, POST staff/scan since M9.2,
  //    POST staff/stamp since M10.3).
  //    API Gateway answers 401 itself, so this proves the authorizer is on
  //    (and that the route exists: a missing one is 404). The POST sends no
  //    body: it must be refused before anything reads one.
  //    The list is in protected-routes.ts (M10.3); api.test.ts checks it.
  for (const [method, route] of PROTECTED_ROUTES) {
    await retry(`${method} /${route} without a token is refused`, async () => {
      const response = await fetch(`${apiUrl}${route}`, {
        method,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status !== 401) {
        throw new Error(`answered ${response.status}, expected 401`);
      }
    });
  }

  // 3. The web app: CloudFront must serve the index.html we just built.
  //    Comparing with web/dist/index.html proves the new version is live
  //    (it names the new JavaScript file, whose name changes with the code).
  const builtIndex = await readFile(
    path.join(__dirname, '../../web/dist/index.html'),
    'utf8',
  );
  await retry('GET web page (index.html is the new build)', async () => {
    const response = await get(webUrl);
    if (!response.headers.get('content-type')?.startsWith('text/html')) {
      throw new Error(
        `content-type is ${response.headers.get('content-type')}`,
      );
    }
    if ((await response.text()) !== builtIndex) {
      throw new Error('served index.html is not the one in web/dist');
    }
  });

  // 4. M5.1: /config.json must be real JSON (not the index.html fallback),
  //    never cached without asking, and point at THIS stack's pool and API.
  await retry("GET /config.json (this stack's pool and API)", async () => {
    const response = await get(`${webUrl}/config.json`);
    const type = response.headers.get('content-type') ?? '';
    if (!type.startsWith('application/json')) {
      throw new Error(`content-type is ${type}`);
    }
    const cacheControl = response.headers.get('cache-control') ?? '';
    if (!cacheControl.includes('no-cache')) {
      throw new Error(`cache-control is "${cacheControl}", expected no-cache`);
    }
    // The same check the app runs, then compare with the stack's outputs.
    const config = parseWebAppConfig(await response.json());
    const expected = {
      stage,
      region: REGION,
      userPoolId,
      userPoolClientId,
      apiUrl,
    };
    if (JSON.stringify(config) !== JSON.stringify(expected)) {
      throw new Error(
        `config.json is ${JSON.stringify(config)}, expected ${JSON.stringify(expected)}`,
      );
    }
  });

  console.log(`Smoke test passed for ${stackName}: ${webUrl}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1); // a non-zero exit code makes the workflow step fail (red)
});
