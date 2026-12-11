// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { configureAuth, isSignedIn } from '../../src/auth/sign-in';

// vi.mock replaces parts of a module for this test file: here configureAuth
// and isSignedIn, so App can start without Amplify or Cognito.
vi.mock('../../src/auth/sign-in', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/auth/sign-in')>()),
  configureAuth: vi.fn(),
  isSignedIn: vi.fn(),
}));

const CONFIG = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

beforeEach(() => {
  vi.clearAllMocks(); // forget calls from the previous test
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/config.json'
        ? new Response(JSON.stringify(CONFIG), {
            headers: { 'content-type': 'application/json' },
          })
        : new Response('{}', { status: 401 }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows the log in screen when nobody is signed in', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(false);
  render(<App />);
  expect(await screen.findByLabelText('Email address')).toBeTruthy();
  // Amplify was pointed at the pool and client from config.json.
  expect(configureAuth).toHaveBeenCalledWith(CONFIG);
});

it('goes straight to the signed-in screen when this phone is signed in', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  render(<App />);
  expect(
    await screen.findByRole('heading', { name: 'You’re logged in' }),
  ).toBeTruthy();
});

it('shows the start error when config.json is broken', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    ),
  );
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    "The app can't start",
  );
  expect(configureAuth).not.toHaveBeenCalled();
});
