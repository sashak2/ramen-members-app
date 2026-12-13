// @vitest-environment jsdom
// Screen 8a. The email → code flow itself is tested in SignInScreen.test.tsx
// (same CodeSignInForm); here: the staff texts and that the flow is wired.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SignInFlow } from '../../src/screens/CodeSignInForm';
import { StaffSignInScreen } from '../../src/screens/StaffSignInScreen';
import { STAFF_MESSAGES } from '../../src/staff/staff-texts';

let flow: {
  sendCode: ReturnType<typeof vi.fn<SignInFlow['sendCode']>>;
  confirmCode: ReturnType<typeof vi.fn<SignInFlow['confirmCode']>>;
};
let onSignedIn: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  flow = { sendCode: vi.fn(), confirmCode: vi.fn() };
  onSignedIn = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows the staff texts and the "What is recorded about you" notice', () => {
  render(<StaffSignInScreen onSignedIn={onSignedIn} flow={flow} />);
  expect(screen.getByText('Staff mode')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Staff sign-in' })).toBeTruthy();
  expect(screen.getByLabelText('Staff email')).toBeTruthy();
  const notice = screen.getByText('What is recorded about you:').parentElement!;
  expect(notice.textContent).toBe(
    'What is recorded about you: your first name, the branch, and the time of each stamp, reward and undo. Kept 2 months, seen by managers.',
  );
  expect(
    screen.getByText(
      'Only accounts the manager added to the staff group can open the scanner.',
    ),
  ).toBeTruthy();
  // The member screen's texts are not here.
  expect(screen.queryByText('Privacy details')).toBeNull();
});

it('email → 8-digit code → "Sign in" → signed in', async () => {
  flow.sendCode.mockResolvedValue({
    email: 'aki@example.com',
    kind: 'SIGN_IN',
  });
  flow.confirmCode.mockResolvedValue({ status: 'SIGNED_IN' });
  render(<StaffSignInScreen onSignedIn={onSignedIn} flow={flow} />);
  const user = userEvent.setup();

  await user.type(screen.getByLabelText('Staff email'), ' Aki@Example.com ');
  await user.click(screen.getByRole('button', { name: 'Send me a code' }));
  expect(flow.sendCode).toHaveBeenCalledWith('aki@example.com');
  expect(
    await screen.findByText(
      'We sent an 8-digit code to aki@example.com. It works for 15 minutes.',
    ),
  ).toBeTruthy();

  await user.type(
    screen.getByLabelText('Enter the code from your email'),
    '12345678',
  );
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(flow.confirmCode).toHaveBeenCalledWith(
    { email: 'aki@example.com', kind: 'SIGN_IN' },
    '12345678',
  );
  expect(onSignedIn).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
});

it('shows "Please sign in again" first when the sign-in ended', () => {
  render(
    <StaffSignInScreen
      onSignedIn={onSignedIn}
      flow={flow}
      notice={STAFF_MESSAGES.signedOut}
    />,
  );
  expect(screen.getByRole('status').textContent).toBe(
    'Please sign in againYour staff sign-in has ended. Sign in with your staff email.',
  );
});
