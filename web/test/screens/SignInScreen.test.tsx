// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeStep } from '../../src/auth/sign-in';
import { SignInFlow, SignInScreen } from '../../src/screens/SignInScreen';
import { MESSAGES } from '../../src/auth/messages';

// The screen is tested with a FAKE flow (no Amplify, no Cognito):
// sign-in.test.ts already tests the real flow against a fake Cognito.

const NEW_MEMBER: CodeStep = { email: 'new@example.com', kind: 'SIGN_UP' };
const MEMBER: CodeStep = { email: 'member@example.com', kind: 'SIGN_IN' };

/** An error with a name, like the ones Amplify throws. */
function named(name: string): Error {
  return Object.assign(new Error('x'), { name });
}

let flow: {
  sendCode: ReturnType<typeof vi.fn<SignInFlow['sendCode']>>;
  confirmCode: ReturnType<typeof vi.fn<SignInFlow['confirmCode']>>;
};
let onSignedIn: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  // vi.fn<Type>() makes a fake function with exactly that type.
  flow = { sendCode: vi.fn(), confirmCode: vi.fn() };
  onSignedIn = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup(); // remove the rendered screen
  vi.restoreAllMocks();
});

function show(stage: 'dev' | 'prod' = 'dev') {
  render(<SignInScreen stage={stage} onSignedIn={onSignedIn} flow={flow} />);
  // userEvent types and clicks like a person (focus, key presses, …).
  return userEvent.setup();
}

const emailBox = () => screen.getByLabelText('Email address');
const codeBox = () => screen.getByLabelText('Enter the code from your email');
const button = (name: string) => screen.getByRole('button', { name });

describe('a message from the app ("Please log in again", screen 7)', () => {
  it('shows it first, and clears it when the member sends a code', async () => {
    flow.sendCode.mockResolvedValue({ kind: 'SIGN_IN', email: 'a@b.ca' });
    render(
      <SignInScreen
        stage="dev"
        onSignedIn={onSignedIn}
        flow={flow}
        notice={MESSAGES.signedOut}
      />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(
      'Please log in againYou were signed out after 30 days. Your stamps are safe.',
    );
    const user = userEvent.setup();
    await user.type(emailBox(), 'a@b.ca');
    await user.click(button('Send me a code'));
    expect(screen.queryByText('Please log in again')).toBeNull();
  });

  it('shows nothing extra without one', () => {
    show();
    expect(screen.queryByText('Please log in again')).toBeNull();
  });
});

describe('email step', () => {
  it('shows the privacy notice and the demo note', () => {
    show();
    expect(
      screen.getByText(
        'We use your email only to send your login code. No ads, no spam.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Demo app \(dev\): test data only/)).toBeTruthy();
  });

  it('says "Demo app" without "(dev)" on prod', () => {
    show('prod');
    expect(screen.getByText(/^Demo app: test data only/)).toBeTruthy();
  });

  it('refuses something that is not an email, without asking Cognito', async () => {
    const user = show();
    await user.type(emailBox(), 'not-an-email');
    await user.click(button('Send me a code'));
    expect(screen.getByRole('alert').textContent).toContain(
      'Check your email address',
    );
    expect(flow.sendCode).not.toHaveBeenCalled();
  });

  it('sends the cleaned email and shows the 6-digit code step for a new member', async () => {
    flow.sendCode.mockResolvedValue(NEW_MEMBER);
    const user = show();
    await user.type(emailBox(), '  New@Example.com ');
    await user.click(button('Send me a code'));
    expect(flow.sendCode).toHaveBeenCalledWith('new@example.com');
    expect(
      screen.getByText('We sent a 6-digit code to new@example.com.'),
    ).toBeTruthy();
    // A sign-up code lasts longer than 15 minutes, so no time is shown.
    expect(screen.queryByText(/15 minutes/)).toBeNull();
  });

  it('shows the 8-digit code step and "15 minutes" for a member', async () => {
    flow.sendCode.mockResolvedValue(MEMBER);
    const user = show();
    await user.type(emailBox(), 'member@example.com{Enter}');
    expect(
      screen.getByText(
        'We sent an 8-digit code to member@example.com. It works for 15 minutes.',
      ),
    ).toBeTruthy();
    expect(codeBox().getAttribute('autocomplete')).toBe('one-time-code');
    expect(codeBox().getAttribute('inputmode')).toBe('numeric');
  });

  it('shows the message for an email that could not be sent', async () => {
    flow.sendCode.mockRejectedValue(named('CodeDeliveryFailureException'));
    const user = show();
    await user.type(emailBox(), 'member@example.com{Enter}');
    expect(screen.getByRole('alert').textContent).toContain(
      'We couldn’t send the email',
    );
    expect(screen.getByLabelText('Email address')).toBeTruthy(); // still step 1
  });

  it('says "offline" at once when the phone has no network', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const user = show();
    await user.type(emailBox(), 'member@example.com{Enter}');
    expect(screen.getByRole('alert').textContent).toContain('You’re offline');
    expect(flow.sendCode).not.toHaveBeenCalled();
  });

  it('turns the button off while sending, so a double tap sends once', async () => {
    // A promise we finish by hand, so the "sending" moment can be checked.
    let finish: (step: CodeStep) => void = () => {};
    flow.sendCode.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = show();
    await user.type(emailBox(), 'member@example.com');
    await user.click(button('Send me a code'));
    const sending = button('Sending…') as HTMLButtonElement;
    expect(sending.disabled).toBe(true);
    await user.click(sending);
    expect(flow.sendCode).toHaveBeenCalledTimes(1);
    finish(MEMBER);
    expect(
      await screen.findByLabelText('Enter the code from your email'),
    ).toBeTruthy();
  });

  it('opens and closes the privacy details', async () => {
    const user = show();
    await user.click(button('Privacy details'));
    const dialog = screen.getByRole('dialog', { name: 'How we use your data' });
    expect(dialog.textContent).toContain(
      'in Canada, on Amazon Web Services (AWS)',
    );
    await user.click(button('Got it'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('code step', () => {
  /** Go to the code step for this CodeStep. */
  async function atCodeStep(step: CodeStep) {
    flow.sendCode.mockResolvedValue(step);
    const user = show();
    await user.type(emailBox(), `${step.email}{Enter}`);
    return user;
  }

  it('signs in with the right code', async () => {
    flow.confirmCode.mockResolvedValue({ status: 'SIGNED_IN' });
    const user = await atCodeStep(MEMBER);
    await user.type(codeBox(), '1234 5678');
    await user.click(button('Log in'));
    expect(flow.confirmCode).toHaveBeenCalledWith(MEMBER, '1234 5678');
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('asks for the whole code before calling Cognito', async () => {
    const user = await atCodeStep(MEMBER);
    await user.type(codeBox(), '123456{Enter}'); // 6 digits, but 8 are needed
    expect(screen.getByRole('alert').textContent).toContain(
      'The code in the email has 8 digits.',
    );
    expect(flow.confirmCode).not.toHaveBeenCalled();
  });

  it('accepts 6 digits for a sign-up code', async () => {
    flow.confirmCode.mockResolvedValue({ status: 'SIGNED_IN' });
    const user = await atCodeStep(NEW_MEMBER);
    await user.type(codeBox(), '123456{Enter}');
    expect(flow.confirmCode).toHaveBeenCalledWith(NEW_MEMBER, '123456');
    expect(onSignedIn).toHaveBeenCalled();
  });

  it.each([
    ['CodeMismatchException', 'That code didn’t work'],
    ['NotAuthorizedException', 'That code has expired'],
    ['LimitExceededException', 'Too many tries'],
    ['NetworkError', 'You’re offline'],
    ['SomethingElse', 'Something went wrong'],
  ])(
    'shows the message for %s and stays on the code step',
    async (name, title) => {
      flow.confirmCode.mockRejectedValue(named(name));
      const user = await atCodeStep(MEMBER);
      await user.type(codeBox(), '12345678{Enter}');
      expect(screen.getByRole('alert').textContent).toContain(title);
      expect(codeBox()).toBeTruthy();
      expect(onSignedIn).not.toHaveBeenCalled();
    },
  );

  it('sends a new code to the same email', async () => {
    const user = await atCodeStep(MEMBER);
    await user.type(codeBox(), '111');
    await user.click(button('Send a new code'));
    expect(flow.sendCode).toHaveBeenLastCalledWith('member@example.com');
    expect(screen.getByRole('status').textContent).toBe(
      'We sent you a new code.',
    );
    expect((codeBox() as HTMLInputElement).value).toBe('');
  });

  it('goes back to the email step with "Use a different email"', async () => {
    const user = await atCodeStep(MEMBER);
    await user.click(button('Use a different email'));
    expect(emailBox()).toBeTruthy();
  });

  it('after confirming an old sign-up, asks for the sign-in code that was sent', async () => {
    flow.confirmCode.mockResolvedValue({
      status: 'NEW_CODE_SENT',
      step: MEMBER,
    });
    const user = await atCodeStep({ ...NEW_MEMBER, email: MEMBER.email });
    await user.type(codeBox(), '123456{Enter}');
    expect(screen.getByRole('status').textContent).toBe(
      'Your email is confirmed. We sent you a sign-in code.',
    );
    expect(screen.getByText(/We sent an 8-digit code/)).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('logs only the error name to the console, never its message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    flow.confirmCode.mockRejectedValue(
      Object.assign(new Error('User member@example.com failed'), {
        name: 'CodeMismatchException',
      }),
    );
    const user = await atCodeStep(MEMBER);
    await user.type(codeBox(), '12345678{Enter}');
    expect(spy).toHaveBeenCalledWith('Sign-in error: CodeMismatchException');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('@');
  });
});
