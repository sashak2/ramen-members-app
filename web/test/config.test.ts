import { describe, expect, it, vi } from 'vitest';
import {
  CONFIG_PATH,
  loadWebAppConfig,
  parseWebAppConfig,
  WebAppConfig,
} from '../src/config';

// A config like the one CDK writes for dev (made-up ids).
const GOOD: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: '1example23456789abcdefghij',
  apiUrl: 'https://abc123defg.execute-api.ca-central-1.amazonaws.com/',
};

describe('parseWebAppConfig', () => {
  it('accepts a good dev config and a good prod config', () => {
    expect(parseWebAppConfig({ ...GOOD })).toStrictEqual(GOOD);
    expect(parseWebAppConfig({ ...GOOD, stage: 'prod' })).toStrictEqual({
      ...GOOD,
      stage: 'prod',
    });
  });

  it('returns only the known fields (an extra field is dropped)', () => {
    expect(parseWebAppConfig({ ...GOOD, extra: 'x' })).toStrictEqual(GOOD);
  });

  it.each([null, 'text', 42, ['a'], undefined])(
    'refuses %j (not a JSON object)',
    (data) => {
      expect(() => parseWebAppConfig(data)).toThrow(
        'Bad web config: not a JSON object',
      );
    },
  );

  // Each row changes ONE field, so each check is tested on its own.
  // "Partial<Record<keyof WebAppConfig, unknown>>": an object that may have
  // any of the config's field names, with values of any type.
  const badRows: [
    string,
    Partial<Record<keyof WebAppConfig, unknown>>,
    string,
  ][] = [
    ['stage test', { stage: 'test' }, 'stage must be "dev" or "prod"'],
    ['stage missing', { stage: undefined }, 'stage must be "dev" or "prod"'],
    ['region a word', { region: 'canada' }, 'region is not an AWS region'],
    ['region a number', { region: 1 }, 'region is not an AWS region'],
    [
      'pool id without "_"',
      { userPoolId: 'ca-central-1AbC' },
      'userPoolId is not a user pool id',
    ],
    [
      'pool id with "/"',
      { userPoolId: 'ca-central-1_Ab/C' },
      'userPoolId is not a user pool id',
    ],
    [
      'pool in another region',
      { userPoolId: 'us-east-1_AbC123xyZ' },
      'userPoolId is not in the same region',
    ],
    [
      'client id empty',
      { userPoolClientId: '' },
      'userPoolClientId is not a client id',
    ],
    [
      'client id with a space',
      { userPoolClientId: 'abc def' },
      'userPoolClientId is not a client id',
    ],
    [
      'client id too long',
      { userPoolClientId: 'a'.repeat(129) },
      'userPoolClientId is not a client id',
    ],
    [
      'api over http',
      { apiUrl: 'http://abc.example.com/' },
      'apiUrl must be an https:// address ending with "/"',
    ],
    [
      'api without "/" at the end',
      { apiUrl: 'https://abc.example.com/v1' },
      'apiUrl must be an https:// address ending with "/"',
    ],
    [
      'api with a query',
      { apiUrl: 'https://abc.example.com/?x=/' },
      'apiUrl must be an https:// address ending with "/"',
    ],
    [
      'api not an address',
      { apiUrl: 'not a url/' },
      'apiUrl must be an https:// address ending with "/"',
    ],
  ];
  it.each(badRows)('refuses %s', (_name, change, problem) => {
    expect(() => parseWebAppConfig({ ...GOOD, ...change })).toThrow(problem);
  });

  it('accepts the longest client id (128 characters)', () => {
    const userPoolClientId = 'a'.repeat(128);
    expect(
      parseWebAppConfig({ ...GOOD, userPoolClientId }).userPoolClientId,
    ).toBe(userPoolClientId);
  });

  it('lists every problem in one error', () => {
    expect(() => parseWebAppConfig({})).toThrow(
      'Bad web config: stage must be "dev" or "prod"; region is not an AWS region; ' +
        'userPoolId is not a user pool id; userPoolClientId is not a client id; ' +
        'apiUrl must be an https:// address ending with "/"',
    );
  });
});

describe('loadWebAppConfig', () => {
  /** A fake fetch that answers once with this body, status and content type. */
  function fakeFetch(body: string, status = 200, type = 'application/json') {
    // vi.fn records how it was called, so the test can check the arguments.
    return vi.fn(
      async () =>
        new Response(body, { status, headers: { 'content-type': type } }),
    );
  }

  it('downloads /config.json without the browser cache and checks it', async () => {
    const fetchFn = fakeFetch(JSON.stringify(GOOD));
    await expect(loadWebAppConfig(fetchFn)).resolves.toStrictEqual(GOOD);
    expect(fetchFn).toHaveBeenCalledWith(CONFIG_PATH, { cache: 'no-store' });
    expect(CONFIG_PATH).toBe('/config.json');
  });

  it('fails on an HTTP error', async () => {
    await expect(loadWebAppConfig(fakeFetch('{}', 404))).rejects.toThrow(
      'Could not load /config.json: HTTP 404',
    );
  });

  it("fails when CloudFront answers with index.html (the file doesn't exist)", async () => {
    const fetchFn = fakeFetch('<!doctype html>', 200, 'text/html');
    await expect(loadWebAppConfig(fetchFn)).rejects.toThrow(
      '/config.json is not JSON (content-type: text/html)',
    );
  });

  it('fails on a bad config', async () => {
    const fetchFn = fakeFetch(JSON.stringify({ ...GOOD, stage: 'test' }));
    await expect(loadWebAppConfig(fetchFn)).rejects.toThrow('Bad web config');
  });
});
