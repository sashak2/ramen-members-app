// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, appModeFor } from '../../src/App';
import {
  accessToken,
  configureAuth,
  isSignedIn,
  signOut,
} from '../../src/auth/sign-in';
import { makeCard } from '../card-fixture';

// vi.mock replaces parts of a module for this test file: here configureAuth
// and isSignedIn, so App can start without Amplify or Cognito.
vi.mock('../../src/auth/sign-in', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/auth/sign-in')>()),
  configureAuth: vi.fn(),
  isSignedIn: vi.fn(),
  signOut: vi.fn(),
  accessToken: vi.fn(),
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
  vi.mocked(accessToken).mockResolvedValue('access-token');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/config.json'
        ? new Response(JSON.stringify(CONFIG), {
            headers: { 'content-type': 'application/json' },
          })
        : url.endsWith('/me/card')
          ? new Response(JSON.stringify(makeCard({ stamps: 2 })))
          : new Response('{}', { status: 404 }),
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

it('goes straight to the member tabs when this phone is signed in', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  render(<App />);
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Card' }).getAttribute('aria-current'),
  ).toBe('page');
  expect(screen.queryByText('You’re logged in')).toBeNull();
});

it('shows the card when this phone is signed in', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  render(<App />);
  expect(await screen.findByText('2 of 10 stamps')).toBeTruthy();
});

it('when the sign-in ended (401): back to log in with "Please log in again"', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  vi.mocked(signOut).mockResolvedValue(undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/config.json'
        ? new Response(JSON.stringify(CONFIG), {
            headers: { 'content-type': 'application/json' },
          })
        : new Response('{"message":"Unauthorized"}', { status: 401 }),
    ),
  );
  render(<App />);
  expect(await screen.findByText('Please log in again')).toBeTruthy();
  expect(screen.getByLabelText('Email address')).toBeTruthy();
  expect(signOut).toHaveBeenCalledTimes(1); // old tokens forgotten
});

it('a normal Sign out shows no "Please log in again"', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  vi.mocked(signOut).mockResolvedValue(undefined);
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Account' }));
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByLabelText('Email address');
  expect(screen.queryByText('Please log in again')).toBeNull();
});

it('Sign out on the Account tab goes back to the log in screen', async () => {
  vi.mocked(isSignedIn).mockResolvedValue(true);
  vi.mocked(signOut).mockResolvedValue(undefined);
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Account' }));
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByLabelText('Email address')).toBeTruthy();
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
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

describe('staff mode at /staff (M8.3)', () => {
  it.each<[string, 'member' | 'staff']>([
    ['/', 'member'],
    ['/staff', 'staff'],
    ['/staff/', 'staff'],
    ['/staff/anything', 'staff'],
    ['/staffroom', 'member'],
    ['/me/staff', 'member'],
  ])('%s → %s', (path, mode) => {
    expect(appModeFor(path)).toBe(mode);
  });

  it('signed out: the staff sign-in screen (8a), not the member one', async () => {
    vi.mocked(isSignedIn).mockResolvedValue(false);
    render(<App mode="staff" />);
    expect(await screen.findByLabelText('Staff email')).toBeTruthy();
    expect(screen.queryByLabelText('Email address')).toBeNull();
    expect(configureAuth).toHaveBeenCalledWith(CONFIG);
  });

  it('signed in: loads GET /staff/me (and never the member card)', async () => {
    vi.mocked(isSignedIn).mockResolvedValue(true);
    const fetchFn = vi.fn(async (url: string) =>
      url === '/config.json'
        ? new Response(JSON.stringify(CONFIG), {
            headers: { 'content-type': 'application/json' },
          })
        : url.endsWith('/staff/me')
          ? new Response(
              JSON.stringify({
                displayName: 'Aki',
                branches: [
                  {
                    branchId: 'br1',
                    name: 'Branch 1',
                    timeZone: 'America/Vancouver',
                  },
                ],
              }),
            )
          : new Response('{}', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchFn);
    render(<App mode="staff" />);
    expect(
      await screen.findByRole('heading', {
        name: 'Which branch is this tablet at?',
      }),
    ).toBeTruthy();
    const urls = fetchFn.mock.calls.map(([url]) => url);
    expect(urls).toContain('https://api.example.com/staff/me');
    expect(urls.some((u) => u.includes('/me/card'))).toBe(false);
  });

  it('Sign out goes back to the STAFF sign-in screen', async () => {
    vi.mocked(isSignedIn).mockResolvedValue(true);
    vi.mocked(signOut).mockResolvedValue(undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/config.json'
          ? new Response(JSON.stringify(CONFIG), {
              headers: { 'content-type': 'application/json' },
            })
          : new Response('{"message":"Forbidden"}', { status: 403 }),
      ),
    );
    render(<App mode="staff" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Staff email')).toBeTruthy();
    expect(screen.queryByText('Please sign in again')).toBeNull();
  });

  it('when the sign-in ended (401): staff sign-in with "Please sign in again"', async () => {
    vi.mocked(isSignedIn).mockResolvedValue(true);
    vi.mocked(signOut).mockResolvedValue(undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/config.json'
          ? new Response(JSON.stringify(CONFIG), {
              headers: { 'content-type': 'application/json' },
            })
          : new Response('{"message":"Unauthorized"}', { status: 401 }),
      ),
    );
    render(<App mode="staff" />);
    expect(await screen.findByText('Please sign in again')).toBeTruthy();
    expect(screen.getByLabelText('Staff email')).toBeTruthy();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
