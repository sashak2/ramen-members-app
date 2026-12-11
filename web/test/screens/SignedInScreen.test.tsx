// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebAppConfig } from '../../src/config';
import { Session, SignedInScreen } from '../../src/screens/SignedInScreen';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

let session: Session;
let signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  signOut = vi.fn(async () => {});
  session = {
    email: async () => 'member@example.com',
    token: async () => 'access-token',
    signOut,
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function ping(status: number) {
  return vi.fn(
    async () =>
      new Response(
        JSON.stringify({ ok: true, userId: 'U1', toppingAt: 5, ramenAt: 10 }),
        { status },
      ),
  );
}

it('shows the masked email and a working API check', async () => {
  const fetchFn = ping(200);
  render(
    <SignedInScreen
      config={CONFIG}
      onSignedOut={() => {}}
      session={session}
      fetchFn={fetchFn}
    />,
  );
  expect(await screen.findByText('Logged in as m•••@example.com')).toBeTruthy();
  expect(await screen.findByText('Connected to the members API.')).toBeTruthy();
  expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/ping', {
    headers: { authorization: 'Bearer access-token' },
    cache: 'no-store',
  });
  // The full email is never shown.
  expect(document.body.textContent).not.toContain('member@example.com');
});

it('says so when the API refuses the token, without logging it', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <SignedInScreen
      config={CONFIG}
      onSignedOut={() => {}}
      session={session}
      fetchFn={ping(401)}
    />,
  );
  expect(
    await screen.findByText(
      'Could not reach the members API. Try again later.',
    ),
  ).toBeTruthy();
  expect(errors).toHaveBeenCalledWith('API answered HTTP 401');
  expect(JSON.stringify(errors.mock.calls)).not.toContain('access-token');
});

it('signs out and tells the app', async () => {
  const onSignedOut = vi.fn();
  render(
    <SignedInScreen
      config={CONFIG}
      onSignedOut={onSignedOut}
      session={session}
      fetchFn={ping(200)}
    />,
  );
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Sign out' }));
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});

it('still signs out on this phone when the revoke call fails (offline)', async () => {
  signOut.mockRejectedValue(new Error('NetworkError'));
  const onSignedOut = vi.fn();
  render(
    <SignedInScreen
      config={CONFIG}
      onSignedOut={onSignedOut}
      session={session}
      fetchFn={ping(200)}
    />,
  );
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Sign out' }));
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});
