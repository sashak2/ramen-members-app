// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebAppConfig } from '../../src/config';
import { MemberHome, type Session } from '../../src/screens/MemberHome';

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

function renderHome(
  overrides: { onSignedOut?: () => void; fetchFn?: typeof fetch } = {},
) {
  render(
    <MemberHome
      config={CONFIG}
      onSignedOut={overrides.onSignedOut ?? (() => {})}
      session={session}
      fetchFn={overrides.fetchFn ?? ping(200)}
    />,
  );
  return userEvent.setup();
}

/** The two tab buttons, found inside the "Main" navigation. */
function tabs() {
  return within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole(
    'button',
  );
}

async function openAccount(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Account' }));
}

it('has exactly two tabs, Card and Account (no Menu in v1), and opens on Card', () => {
  renderHome();
  expect(tabs().map((tab) => tab.textContent)).toStrictEqual([
    'Card',
    'Account',
  ]);
  expect(
    screen.getByRole('button', { name: 'Card' }).getAttribute('aria-current'),
  ).toBe('page');
  expect(
    screen
      .getByRole('button', { name: 'Account' })
      .hasAttribute('aria-current'),
  ).toBe(false);
  expect(
    screen.getByRole('heading', { level: 1, name: 'Members' }),
  ).toBeTruthy();
});

it('Card tab (temporary): checks the API with the access token', async () => {
  const fetchFn = ping(200);
  renderHome({ fetchFn });
  expect(await screen.findByText('Connected to the members API.')).toBeTruthy();
  expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/ping', {
    headers: { authorization: 'Bearer access-token' },
    cache: 'no-store',
  });
});

it('Card tab (temporary): says so when the API refuses, without logging the token', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  renderHome({ fetchFn: ping(401) });
  expect(
    await screen.findByText(
      'Could not reach the members API. Try again later.',
    ),
  ).toBeTruthy();
  expect(errors).toHaveBeenCalledWith('API answered HTTP 401');
  expect(JSON.stringify(errors.mock.calls)).not.toContain('access-token');
});

it('switches to the Account tab and back', async () => {
  const user = renderHome();
  await openAccount(user);
  expect(
    screen
      .getByRole('button', { name: 'Account' })
      .getAttribute('aria-current'),
  ).toBe('page');
  expect(screen.getByText('Signed in as')).toBeTruthy();
  expect(screen.queryByText('Connected to the members API.')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Card' }));
  expect(screen.queryByText('Signed in as')).toBeNull();
  expect(await screen.findByText('Connected to the members API.')).toBeTruthy();
});

it('Account: shows only the masked email, and not the old "only your email" line', async () => {
  const user = renderHome();
  await openAccount(user);
  expect(await screen.findByText('m•••@example.com')).toBeTruthy();
  expect(document.body.textContent).not.toContain('member@example.com');
  expect(document.body.textContent).not.toContain('We only store');
});

it('reads the email once, not again on every tab switch', async () => {
  const email = vi.fn(async () => 'member@example.com');
  session.email = email;
  const user = renderHome();
  await openAccount(user);
  await user.click(screen.getByRole('button', { name: 'Card' }));
  await openAccount(user);
  expect(await screen.findByText('m•••@example.com')).toBeTruthy();
  expect(email).toHaveBeenCalledTimes(1);
});

it('Account: still works when the email cannot be read', async () => {
  session.email = async () => {
    throw new Error('UserUnAuthenticatedException');
  };
  const user = renderHome();
  await openAccount(user);
  expect(screen.getByText('Signed in as')).toBeTruthy();
  expect(screen.getByText('…')).toBeTruthy();
});

it('Account: opens and closes "How we use your data"', async () => {
  const user = renderHome();
  await openAccount(user);
  await user.click(
    screen.getByRole('button', { name: 'How we use your data' }),
  );
  const sheet = screen.getByRole('dialog', { name: 'How we use your data' });
  expect(sheet.textContent).toContain('in Canada, on Amazon Web Services');
  await user.click(within(sheet).getByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Account: Delete my data is off until M13, and says why', async () => {
  const user = renderHome();
  await openAccount(user);
  const button = screen.getByRole('button', { name: 'Delete my data' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  const noteId = button.getAttribute('aria-describedby') ?? '';
  expect(document.getElementById(noteId)?.textContent).toContain(
    'Coming soon.',
  );
});

it('Account: Sign out signs out and tells the app', async () => {
  const onSignedOut = vi.fn();
  const user = renderHome({ onSignedOut });
  await openAccount(user);
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});

it('Account: Sign out is off while it runs (no double tap)', async () => {
  // A sign-out that waits until we let it finish.
  let finish: () => void = () => {};
  signOut.mockImplementation(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const onSignedOut = vi.fn();
  const user = renderHome({ onSignedOut });
  await openAccount(user);
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  const busy = screen.getByRole('button', { name: 'Signing out…' });
  expect((busy as HTMLButtonElement).disabled).toBe(true);
  expect(onSignedOut).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  expect(signOut).toHaveBeenCalledTimes(1);
});

it('Account: still signs out on this phone when the revoke call fails (offline)', async () => {
  signOut.mockRejectedValue(new Error('NetworkError'));
  const onSignedOut = vi.fn();
  const user = renderHome({ onSignedOut });
  await openAccount(user);
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});
