// Member sign-in (M5.3): email → code → signed in, with Amplify Auth.
// Amplify talks to Cognito and keeps the tokens (in the browser's
// localStorage) and refreshes them. This file only decides WHICH Amplify
// calls to make, so the screens stay simple.
//
// One email field for everyone (screen 1), so the app first tries to SIGN UP:
//  - new email      → Cognito sends a 6-digit confirmation code (sign-up)
//  - known email    → "UsernameExistsException" → SIGN IN instead, and
//                     Cognito sends an 8-digit sign-in code
//  - signed up but never confirmed → sign-in answers "confirm sign-up first",
//                     so we send a new 6-digit confirmation code
// Why sign up first: sign-in can't tell us that an email is unknown (the
// user pool hides that on purpose, "prevent user existence errors"), so a
// sign-in for a new email would wait for a code that never comes.
// "aws-amplify" is Amplify's main package; we import only its auth part,
// so the app's JavaScript contains only the auth code (the rest is unused).
import { Amplify } from 'aws-amplify';
import * as amplifyAuth from 'aws-amplify/auth';
import type { WebAppConfig } from '../config';

/**
 * The Amplify functions we use. "typeof import(...)" is the type of the
 * whole module; Pick keeps only these names. The app passes the real
 * module, so the types are Amplify's own.
 */
export type AuthApi = Pick<
  typeof amplifyAuth,
  | 'signUp'
  | 'confirmSignUp'
  | 'autoSignIn'
  | 'resendSignUpCode'
  | 'signIn'
  | 'confirmSignIn'
  | 'signOut'
  | 'getCurrentUser'
  | 'fetchAuthSession'
>;

/** Which code the member was sent. Cognito fixes the lengths. */
export type CodeKind = 'SIGN_UP' | 'SIGN_IN';

export const CODE_LENGTH: Record<CodeKind, number> = {
  SIGN_UP: 6, // sign-up confirmation code
  SIGN_IN: 8, // email sign-in code (EMAIL_OTP)
};

/** The code step: who we sent a code to, and which kind. */
export interface CodeStep {
  email: string;
  kind: CodeKind;
}

/** Tells Amplify which user pool and client to use. Call once at start. */
export function configureAuth(config: WebAppConfig): void {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: config.userPoolId,
        userPoolClientId: config.userPoolClientId,
        loginWith: { email: true },
      },
    },
  });
}

/** Emails are case-insensitive in our user pool; we also drop spaces. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A simple shape check before we ask Cognito (Cognito checks properly). */
export function looksLikeEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Keeps only digits (people paste codes with spaces or dashes). */
export function cleanCode(code: string): string {
  return code.replace(/\D/g, '');
}

/**
 * Step 1: send a code to this email. Returns which code was sent.
 * "api = amplifyAuth": the real Amplify by default; tests pass the same
 * Amplify but with a fake Cognito behind it.
 */
export async function sendCode(
  rawEmail: string,
  api: AuthApi = amplifyAuth,
): Promise<CodeStep> {
  const email = normalizeEmail(rawEmail);
  try {
    // No password: members sign in with email codes only.
    // autoSignIn: after the code is confirmed, Amplify signs the member in
    // with the session Cognito returns, so no second code is needed.
    await api.signUp({
      username: email,
      options: {
        userAttributes: { email },
        autoSignIn: { authFlowType: 'USER_AUTH' },
      },
    });
    return { email, kind: 'SIGN_UP' };
  } catch (error) {
    if (errorName(error) !== 'UsernameExistsException') {
      throw error;
    }
  }

  const result = await api.signIn({
    username: email,
    options: { authFlowType: 'USER_AUTH', preferredChallenge: 'EMAIL_OTP' },
  });
  switch (result.nextStep.signInStep) {
    case 'CONFIRM_SIGN_IN_WITH_EMAIL_CODE':
      return { email, kind: 'SIGN_IN' };
    case 'CONFIRM_SIGN_UP':
      // Signed up earlier but never typed the code: send a new one.
      await api.resendSignUpCode({ username: email });
      return { email, kind: 'SIGN_UP' };
    default:
      // Anything else (e.g. a password step) is not set up for members.
      throw new SignInError('UNEXPECTED_STEP', result.nextStep.signInStep);
  }
}

/** What happened after the member typed a code. */
export type ConfirmResult =
  | { status: 'SIGNED_IN' }
  // The email is confirmed but there was no session to sign in with:
  // a sign-in code was sent, show the code step again.
  | { status: 'NEW_CODE_SENT'; step: CodeStep };

/** Step 2: check the code the member typed. */
export async function confirmCode(
  step: CodeStep,
  rawCode: string,
  api: AuthApi = amplifyAuth,
): Promise<ConfirmResult> {
  const code = cleanCode(rawCode);

  if (step.kind === 'SIGN_IN') {
    const result = await api.confirmSignIn({ challengeResponse: code });
    if (result.nextStep.signInStep !== 'DONE') {
      throw new SignInError('UNEXPECTED_STEP', result.nextStep.signInStep);
    }
    return { status: 'SIGNED_IN' };
  }

  const confirmed = await api.confirmSignUp({
    username: step.email,
    confirmationCode: code,
  });
  if (confirmed.nextStep.signUpStep === 'COMPLETE_AUTO_SIGN_IN') {
    const result = await api.autoSignIn();
    if (result.nextStep.signInStep !== 'DONE') {
      throw new SignInError('UNEXPECTED_STEP', result.nextStep.signInStep);
    }
    return { status: 'SIGNED_IN' };
  }
  // No auto sign-in (the sign-up started on another day or device):
  // the email is confirmed now, so start a normal sign-in.
  return { status: 'NEW_CODE_SENT', step: await sendCode(step.email, api) };
}

/** Is someone signed in on this phone? (Amplify reads its stored tokens.) */
export async function isSignedIn(api: AuthApi = amplifyAuth): Promise<boolean> {
  try {
    await api.getCurrentUser();
    return true;
  } catch {
    return false;
  }
}

/**
 * The access token for our API (it has our userId claim). Amplify
 * refreshes it with the refresh token when it has expired.
 * Never log or show the token.
 */
export async function accessToken(api: AuthApi = amplifyAuth): Promise<string> {
  const session = await api.fetchAuthSession();
  const token = session.tokens?.accessToken;
  if (!token) {
    throw new SignInError('SIGNED_OUT', 'no access token');
  }
  return token.toString();
}

/** The signed-in member's email, from the ID token (no extra request). */
export async function signedInEmail(
  api: AuthApi = amplifyAuth,
): Promise<string> {
  const session = await api.fetchAuthSession();
  const email = session.tokens?.idToken?.payload.email;
  if (typeof email !== 'string') {
    throw new SignInError('SIGNED_OUT', 'no email in the ID token');
  }
  return email;
}

/** "member@example.com" → "m•••@example.com" (the design's masked email). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) {
    return '•••';
  }
  return `${email[0]}•••${email.slice(at)}`;
}

/** Sign out on this phone: Amplify revokes the refresh token and forgets all tokens. */
export async function signOut(api: AuthApi = amplifyAuth): Promise<void> {
  await api.signOut();
}

/** Our own errors, with a code like the API's error codes. */
export class SignInError extends Error {
  constructor(
    readonly code: 'UNEXPECTED_STEP' | 'SIGNED_OUT',
    detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'SignInError';
  }
}

/** The error's name (Amplify uses Cognito's names, e.g. CodeMismatchException). */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
