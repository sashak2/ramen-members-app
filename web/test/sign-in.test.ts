// @vitest-environment jsdom
// jsdom = a browser-like environment in Node.js (localStorage, window…),
// which Amplify needs to store its tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accessToken,
  cleanCode,
  CODE_LENGTH,
  configureAuth,
  confirmCode,
  isSignedIn,
  looksLikeEmail,
  normalizeEmail,
  sendCode,
  signedInEmail,
  signOut,
} from '../src/auth/sign-in';
import {
  FakeCognito,
  SIGN_IN_CODE,
  SIGN_UP_CODE,
  USER_ID,
} from './fake-cognito';

const EMAIL = 'member@example.com';
let cognito: FakeCognito;

beforeEach(() => {
  localStorage.clear();
  cognito = new FakeCognito();
  cognito.install();
  configureAuth({
    stage: 'dev',
    region: 'ca-central-1',
    userPoolId: 'ca-central-1_Test123',
    userPoolClientId: 'testclient',
    apiUrl: 'https://api.example.com/',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The userId claim of the access token Amplify hands to our API calls. */
async function userIdInToken(): Promise<string> {
  const payload = (await accessToken()).split('.')[1];
  const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
  return (JSON.parse(text) as { userId: string }).userId;
}

describe('a new member', () => {
  // Amplify ignores a 2nd autoSignIn() call within 300 ms of the last one
  // (a "debounce"): the ignored call never finishes. Tests run fast, so wait
  // after each test. (In the app the Log in button is disabled while busy,
  // so a double tap can't cause this.)
  afterEach(() => new Promise((resolve) => setTimeout(resolve, 350)));

  it('signs up with a 6-digit code and is signed in, without a second code', async () => {
    const step = await sendCode(EMAIL);
    expect(step).toStrictEqual({ email: EMAIL, kind: 'SIGN_UP' });
    expect(cognito.actions()).toStrictEqual(['SignUp']);

    await expect(confirmCode(step, SIGN_UP_CODE)).resolves.toStrictEqual({
      status: 'SIGNED_IN',
    });
    expect(cognito.actions()).toStrictEqual([
      'SignUp',
      'ConfirmSignUp',
      'InitiateAuth', // auto sign-in with the session from ConfirmSignUp
    ]);
    expect(cognito.calls[2].body.Session).toBe('confirmed-session');
    expect(await isSignedIn()).toBe(true);
    expect(await signedInEmail()).toBe(EMAIL);
    expect(await userIdInToken()).toBe(USER_ID);
  });

  it('signs up with only the email: no password, no other attributes', async () => {
    await sendCode(EMAIL);
    const body = cognito.calls[0].body;
    expect(body.Username).toBe(EMAIL);
    expect(body.UserAttributes).toStrictEqual([
      { Name: 'email', Value: EMAIL },
    ]);
    expect(body).not.toHaveProperty('Password');
    expect(body.ClientId).toBe('testclient');
  });

  it('gets "CodeMismatchException" for a wrong code and can try again', async () => {
    const step = await sendCode(EMAIL);
    await expect(confirmCode(step, '000000')).rejects.toMatchObject({
      name: 'CodeMismatchException',
    });
    expect(await isSignedIn()).toBe(false);
    await expect(confirmCode(step, SIGN_UP_CODE)).resolves.toStrictEqual({
      status: 'SIGNED_IN',
    });
  });
});

describe('a member who already has an account', () => {
  beforeEach(() => cognito.addUser(EMAIL));

  it('gets an 8-digit sign-in code instead (sign-up says the email exists)', async () => {
    const step = await sendCode(EMAIL);
    expect(step).toStrictEqual({ email: EMAIL, kind: 'SIGN_IN' });
    expect(cognito.actions()).toStrictEqual(['SignUp', 'InitiateAuth']);
    const auth = cognito.calls[1].body;
    expect(auth.AuthFlow).toBe('USER_AUTH');
    expect(auth.AuthParameters).toMatchObject({
      USERNAME: EMAIL,
      PREFERRED_CHALLENGE: 'EMAIL_OTP',
    });

    await expect(confirmCode(step, SIGN_IN_CODE)).resolves.toStrictEqual({
      status: 'SIGNED_IN',
    });
    expect(cognito.calls[2].action).toBe('RespondToAuthChallenge');
    expect(cognito.calls[2].body.ChallengeResponses).toMatchObject({
      EMAIL_OTP_CODE: SIGN_IN_CODE,
    });
    expect(await userIdInToken()).toBe(USER_ID);
  });

  it('finds the account whatever the case and spaces of the email', async () => {
    const step = await sendCode('  Member@Example.COM ');
    expect(step).toStrictEqual({ email: EMAIL, kind: 'SIGN_IN' });
  });

  it('accepts a code typed with spaces or dashes', async () => {
    const step = await sendCode(EMAIL);
    await expect(confirmCode(step, '1234 5678')).resolves.toStrictEqual({
      status: 'SIGNED_IN',
    });
  });

  it('gets "NotAuthorizedException" when the sign-in session has expired', async () => {
    cognito.expireSessions = true;
    const step = await sendCode(EMAIL);
    await expect(confirmCode(step, SIGN_IN_CODE)).rejects.toMatchObject({
      name: 'NotAuthorizedException',
    });
    expect(await isSignedIn()).toBe(false);
  });

  it('signs out: the tokens are gone and the refresh token is revoked', async () => {
    await confirmCode(await sendCode(EMAIL), SIGN_IN_CODE);
    expect(Object.keys(localStorage).length).toBeGreaterThan(0);

    await signOut();
    expect(await isSignedIn()).toBe(false);
    expect(cognito.actions()).toContain('RevokeToken');
    await expect(accessToken()).rejects.toThrow('SIGNED_OUT');
    // Amplify keeps no token in localStorage after sign-out.
    const left = Object.values(localStorage).join(' ');
    expect(left).not.toMatch(/eyJ|fake-refresh-token/);
  });
});

describe('a member who signed up but never typed the code', () => {
  beforeEach(() => cognito.addUser(EMAIL, false));

  it('gets a new 6-digit code, then a sign-in code after confirming', async () => {
    const step = await sendCode(EMAIL);
    expect(step).toStrictEqual({ email: EMAIL, kind: 'SIGN_UP' });
    expect(cognito.actions()).toStrictEqual([
      'SignUp',
      'InitiateAuth', // "UserNotConfirmedException"
      'ResendConfirmationCode',
    ]);

    // No auto sign-in here (no sign-up in this visit), so a sign-in code follows.
    const result = await confirmCode(step, SIGN_UP_CODE);
    expect(result).toStrictEqual({
      status: 'NEW_CODE_SENT',
      step: { email: EMAIL, kind: 'SIGN_IN' },
    });
    expect(cognito.isConfirmed(EMAIL)).toBe(true);
    if (result.status !== 'NEW_CODE_SENT') throw new Error('narrowing');
    await expect(confirmCode(result.step, SIGN_IN_CODE)).resolves.toStrictEqual(
      {
        status: 'SIGNED_IN',
      },
    );
  });
});

describe('problems before any code', () => {
  it('passes on "CodeDeliveryFailureException" (email could not be sent)', async () => {
    cognito.undeliverable.add(EMAIL);
    await expect(sendCode(EMAIL)).rejects.toMatchObject({
      name: 'CodeDeliveryFailureException',
    });
  });

  it('fails when the phone is offline', async () => {
    cognito.offline = true;
    await expect(sendCode(EMAIL)).rejects.toBeInstanceOf(Error);
  });

  it('is signed out at the start', async () => {
    expect(await isSignedIn()).toBe(false);
    await expect(signedInEmail()).rejects.toThrow('SIGNED_OUT');
  });
});

describe('small helpers', () => {
  it.each([
    ['  A@B.CA ', 'a@b.ca'],
    ['me+member1@Example.com', 'me+member1@example.com'],
  ])('normalizeEmail(%j) = %j', (input, expected) => {
    expect(normalizeEmail(input)).toBe(expected);
  });

  it.each([
    ['me@example.com', true],
    ['me+member1@example.co.uk', true],
    ['me@example', false],
    ['me example@example.com', false],
    ['@example.com', false],
    ['', false],
  ])('looksLikeEmail(%j) = %j', (input, expected) => {
    expect(looksLikeEmail(input)).toBe(expected);
  });

  it.each([
    ['1234 5678', '12345678'],
    ['123-456', '123456'],
    ['  12345678\n', '12345678'],
    ['abc', ''],
  ])('cleanCode(%j) = %j', (input, expected) => {
    expect(cleanCode(input)).toBe(expected);
  });

  it('knows the code lengths Cognito uses', () => {
    expect(CODE_LENGTH).toStrictEqual({ SIGN_UP: 6, SIGN_IN: 8 });
  });
});
