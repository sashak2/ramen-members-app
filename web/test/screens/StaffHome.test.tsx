// @vitest-environment jsdom
// Staff mode after sign-in (M8.3): GET /staff/me → branch picker (8b) or
// scan screen (4), and the messages (8c).
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignInError } from '../../src/auth/sign-in';
import type { WebAppConfig } from '../../src/config';
import { StaffHome, type StaffSession } from '../../src/screens/StaffHome';
import { TABLET_BRANCH_KEY } from '../../src/staff/tablet-branch';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

const BR1 = {
  branchId: 'br1',
  name: 'Branch 1',
  timeZone: 'America/Vancouver',
};
const BR2 = {
  branchId: 'br2',
  name: 'Branch 2',
  timeZone: 'America/Vancouver',
};
const ME = { displayName: 'Aki', branches: [BR1, BR2] };

let session: StaffSession;
let signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;
let onSignedOut: ReturnType<typeof vi.fn<() => void>>;
let onSessionEnded: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  localStorage.clear();
  signOut = vi.fn(async () => {});
  session = { token: async () => 'staff-token', signOut };
  onSignedOut = vi.fn();
  onSessionEnded = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A fetch that answers GET /staff/me with this status and body. */
function staffMe(status: number, body: unknown = ME) {
  return vi.fn(async (url: string) => {
    expect(url).toBe('https://api.example.com/staff/me');
    return new Response(JSON.stringify(body), { status });
  });
}

function show(fetchFn: ReturnType<typeof staffMe>) {
  render(
    <StaffHome
      config={CONFIG}
      onSignedOut={onSignedOut}
      onSessionEnded={onSessionEnded}
      session={session}
      fetchFn={fetchFn as unknown as typeof fetch}
    />,
  );
  return userEvent.setup();
}

const saveBranch = (branchId: string, name: string) =>
  localStorage.setItem(TABLET_BRANCH_KEY, JSON.stringify({ branchId, name }));

describe('first time on this tablet (no branch saved): 8b', () => {
  it('lists only the profile branches, picks the first, saves the choice', async () => {
    const fetchFn = staffMe(200);
    const user = show(fetchFn);

    expect(
      await screen.findByRole('heading', {
        name: 'Which branch is this tablet at?',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Staff mode · Aki')).toBeTruthy();
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toStrictEqual(['br1', 'br2']);
    expect(radios[0].checked).toBe(true);
    // No Cancel the first time: the tablet has no branch to go back to.
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    await user.click(screen.getByLabelText(/Branch 2/));
    await user.click(
      screen.getByRole('button', { name: 'Use Branch 2 on this tablet' }),
    );

    expect(
      screen.getByRole('heading', { name: 'Scan member QR' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Aki at Branch 2. Change branch' })
        .textContent,
    ).toBe('Aki · Branch 2');
    expect(localStorage.getItem(TABLET_BRANCH_KEY)).toBe(
      '{"branchId":"br2","name":"Branch 2"}',
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('a branch is saved on this tablet', () => {
  it('goes straight to the scan screen (the camera comes in M9)', async () => {
    saveBranch('br1', 'Branch 1');
    show(staffMe(200));
    expect(
      await screen.findByRole('button', {
        name: 'Aki at Branch 1. Change branch',
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'The camera scanner comes in the next update of this demo.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('No QR (phone dead or offline)? No stamp this visit.'),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the name from the API (a renamed branch), not the saved one', async () => {
    saveBranch('br1', 'Old name');
    show(staffMe(200));
    expect(
      await screen.findByRole('button', {
        name: 'Aki at Branch 1. Change branch',
      }),
    ).toBeTruthy();
  });

  it('change branch: the chip opens 8b with the current branch, Cancel goes back', async () => {
    saveBranch('br2', 'Branch 2');
    const user = show(staffMe(200));
    await user.click(
      await screen.findByRole('button', {
        name: 'Aki at Branch 2. Change branch',
      }),
    );
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios[1].checked).toBe(true); // starts on the tablet's branch
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.getByRole('heading', { name: 'Scan member QR' }),
    ).toBeTruthy();
    expect(localStorage.getItem(TABLET_BRANCH_KEY)).toContain('br2');
  });

  it('change branch: choosing another one saves it', async () => {
    saveBranch('br2', 'Branch 2');
    const user = show(staffMe(200));
    await user.click(
      await screen.findByRole('button', {
        name: 'Aki at Branch 2. Change branch',
      }),
    );
    await user.click(screen.getByLabelText(/Branch 1/));
    await user.click(
      screen.getByRole('button', { name: 'Use Branch 1 on this tablet' }),
    );
    expect(
      screen.getByRole('button', { name: 'Aki at Branch 1. Change branch' }),
    ).toBeTruthy();
    expect(localStorage.getItem(TABLET_BRANCH_KEY)).toContain('br1');
  });

  it('a branch that is not in this profile: "Not set up for this branch" (8c)', async () => {
    saveBranch('br2', 'Branch 2');
    show(staffMe(200, { displayName: 'Bo', branches: [BR1] }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'Not set up for this branchYour profile doesn’t include Branch 2. Ask the manager to add it, or change this tablet’s branch.',
    );
    expect(
      screen.getByText('Change this tablet’s branch to scan.'),
    ).toBeTruthy();
    // The saved branch stays: it belongs to the tablet, not to this person.
    expect(localStorage.getItem(TABLET_BRANCH_KEY)).toContain('br2');
  });

  it('a broken saved value: asks again (8b)', async () => {
    localStorage.setItem(TABLET_BRANCH_KEY, 'not json');
    show(staffMe(200));
    expect(
      await screen.findByRole('heading', {
        name: 'Which branch is this tablet at?',
      }),
    ).toBeTruthy();
  });
});

describe('refusals and problems', () => {
  it.each<[string, number, unknown, string, string]>([
    [
      'not in the staff group (API Gateway 403)',
      403,
      { message: 'Forbidden' },
      'Not a staff account',
      'Only accounts the manager added to the staff group can add stamps. If the manager just added you, sign out and sign in again.',
    ],
    [
      'no profile (403 NO_STAFF_PROFILE)',
      403,
      { error: 'NO_STAFF_PROFILE' },
      'Not set up yet',
      'Your staff account has no branches yet. Ask the manager to add you.',
    ],
    [
      'no open branches',
      200,
      { displayName: 'Aki', branches: [] },
      'No open branches',
      'None of the branches in your staff profile is open. Ask the manager to check your branches.',
    ],
  ])('%s: a message + Sign out', async (_, status, body, title, text) => {
    saveBranch('br1', 'Branch 1');
    const user = show(staffMe(status, body));
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'Scan member QR' }),
    ).toBeNull();
    // The "member card" link is only for "Not a staff account".
    expect(screen.queryByRole('link') !== null).toBe(
      title === 'Not a staff account',
    );
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it('only "Not a staff account" links back to the member card', async () => {
    show(staffMe(403, { message: 'Forbidden' }));
    const link = await screen.findByRole('link', {
      name: 'Open my member card instead',
    });
    expect(link.getAttribute('href')).toBe('/');
  });

  it('401: the sign-in ended → old tokens forgotten, then onSessionEnded', async () => {
    show(staffMe(401, { message: 'Unauthorized' }));
    await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('no token any more (SIGNED_OUT) → the same', async () => {
    session.token = async () => {
      throw new SignInError('SIGNED_OUT', 'no access token');
    };
    const fetchFn = staffMe(200);
    show(fetchFn);
    await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('500: "Something went wrong" + Try again loads again', async () => {
    const fetchFn = staffMe(500, { error: 'SERVER_ERROR' });
    const user = show(fetchFn);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'We couldn’t load your staff profile.',
    );
    expect(console.error).toHaveBeenCalledWith(
      'Staff error: API answered HTTP 500 SERVER_ERROR',
    );
    fetchFn.mockImplementation(async () => new Response(JSON.stringify(ME)));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Which branch is this tablet at?',
      }),
    ).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('offline: no request, a message, and it loads by itself when back online', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchFn = staffMe(200);
    show(fetchFn);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You’re offlineStaff mode needs the internet. Connect, then tap Try again.',
    );
    expect(fetchFn).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(
      await screen.findByRole('heading', {
        name: 'Which branch is this tablet at?',
      }),
    ).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('sign out', () => {
  it('from the scan screen: signs out, keeps the tablet branch', async () => {
    saveBranch('br1', 'Branch 1');
    const user = show(staffMe(200));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(TABLET_BRANCH_KEY)).toContain('br1');
  });

  it('still signs out when the revoke call fails (offline)', async () => {
    signOut.mockRejectedValue(new Error('NetworkError'));
    saveBranch('br1', 'Branch 1');
    const user = show(staffMe(200));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  });
});
