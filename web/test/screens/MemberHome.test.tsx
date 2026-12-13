// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebAppConfig } from '../../src/config';
import { MemberHome, type Session } from '../../src/screens/MemberHome';
import { cardFetch, makeCard } from '../card-fixture';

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

/** How many times GET /me/card was called (the QR panel's calls not counted). */
const cardCalls = (fetchFn: ReturnType<typeof vi.fn>) =>
  fetchFn.mock.calls.filter(([url]) => String(url).endsWith('/me/card')).length;

function card(status = 200) {
  return vi.fn(cardFetch(status === 200 ? makeCard({ stamps: 3 }) : status));
}

function renderHome(
  overrides: {
    onSignedOut?: () => void;
    onSessionEnded?: () => void;
    fetchFn?: typeof fetch;
  } = {},
) {
  render(
    <MemberHome
      config={CONFIG}
      onSignedOut={overrides.onSignedOut ?? (() => {})}
      onSessionEnded={overrides.onSessionEnded ?? (() => {})}
      session={session}
      fetchFn={overrides.fetchFn ?? card()}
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

it('Card tab: shows the card from GET /me/card', async () => {
  const fetchFn = card();
  renderHome({ fetchFn });
  expect(await screen.findByText('3 of 10 stamps')).toBeTruthy();
  expect(cardCalls(fetchFn)).toBe(1);
});

it('loads the card once, not again when the email arrives (stable callbacks)', async () => {
  const fetchFn = card();
  renderHome({ fetchFn });
  await screen.findByText('3 of 10 stamps');
  // The email arrives after the card started loading and re-renders
  // MemberHome; the card must not be loaded a second time.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(cardCalls(fetchFn)).toBe(1);
});

it('when the sign-in ended: forgets the tokens, then tells the app', async () => {
  const onSessionEnded = vi.fn();
  renderHome({ fetchFn: card(401), onSessionEnded });
  await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
  expect(signOut).toHaveBeenCalledTimes(1);
});

it('when the sign-in ended and the sign-out fails too: still tells the app', async () => {
  signOut.mockRejectedValue(new Error('NetworkError'));
  const onSessionEnded = vi.fn();
  renderHome({ fetchFn: card(401), onSessionEnded });
  await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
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
  expect(screen.queryByText('3 of 10 stamps')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Card' }));
  expect(screen.queryByText('Signed in as')).toBeNull();
  expect(await screen.findByText('3 of 10 stamps')).toBeTruthy();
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
