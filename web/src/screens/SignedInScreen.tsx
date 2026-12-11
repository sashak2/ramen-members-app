// A temporary "you're logged in" screen (M5.3). It proves the whole path:
// Amplify's access token → API Gateway's JWT check → our /me function.
// M6 replaces it with the card screens and the Card · Menu · Account tabs.
import { useEffect, useState } from 'react';
import { ApiError, pingMe } from '../api';
import type { WebAppConfig } from '../config';
import {
  accessToken,
  maskEmail,
  signedInEmail,
  signOut,
} from '../auth/sign-in';

/** What this screen needs from sign-in. Tests pass fakes. */
export interface Session {
  email: () => Promise<string>;
  token: () => Promise<string>;
  signOut: () => Promise<void>;
}

const realSession: Session = {
  email: () => signedInEmail(),
  token: () => accessToken(),
  signOut: () => signOut(),
};

interface Props {
  config: WebAppConfig;
  onSignedOut: () => void;
  session?: Session;
  fetchFn?: typeof fetch;
}

type ApiCheck = 'checking' | 'ok' | 'failed';

export function SignedInScreen({
  config,
  onSignedOut,
  session = realSession,
  fetchFn = fetch,
}: Props) {
  const [email, setEmail] = useState<string | null>(null);
  const [apiCheck, setApiCheck] = useState<ApiCheck>('checking');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    session.email().then(
      (value) => active && setEmail(value),
      () => active && setEmail(null),
    );
    session
      .token()
      .then((token) => pingMe(config, token, fetchFn))
      .then(
        () => active && setApiCheck('ok'),
        (error: unknown) => {
          // Status only: never log the token.
          console.error(
            error instanceof ApiError ? error.message : 'API check failed',
          );
          if (active) setApiCheck('failed');
        },
      );
    return () => {
      active = false;
    };
  }, [config, session, fetchFn]);

  async function onSignOut() {
    setSigningOut(true);
    try {
      await session.signOut();
    } catch {
      // Amplify forgets the tokens on this phone even if the revoke call
      // failed (e.g. offline), so the member is signed out either way.
    }
    onSignedOut();
  }

  return (
    <main className="screen">
      <h1>You’re logged in</h1>
      <p>{email ? `Logged in as ${maskEmail(email)}` : ' '}</p>
      <p role="status" className="note">
        {apiCheck === 'checking' && 'Checking the connection…'}
        {apiCheck === 'ok' && 'Connected to the members API.'}
        {apiCheck === 'failed' &&
          'Could not reach the members API. Try again later.'}
      </p>
      <p className="note">
        Your stamp card comes in the next version of this demo.
      </p>
      <button
        type="button"
        className="primary wide"
        onClick={onSignOut}
        disabled={signingOut}
      >
        Sign out
      </button>
    </main>
  );
}
