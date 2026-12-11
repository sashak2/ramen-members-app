import { useEffect, useState } from 'react';
import { configureAuth, isSignedIn } from './auth/sign-in';
import { loadWebAppConfig, WebAppConfig } from './config';
import { SignedInScreen } from './screens/SignedInScreen';
import { SignInScreen } from './screens/SignInScreen';

// What the app knows right now. A "discriminated union": "status" says which
// case it is, and TypeScript only lets us read "config" when it exists.
type AppState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'signedOut'; config: WebAppConfig }
  | { status: 'signedIn'; config: WebAppConfig };

export function App() {
  const [state, setState] = useState<AppState>({ status: 'loading' });

  // On start: load /config.json (M5.1), point Amplify at our user pool, and
  // ask Amplify whether this phone already has a signed-in member.
  useEffect(() => {
    // StrictMode runs effects twice in dev; "active" stops the old run.
    let active = true;
    async function start() {
      const config = await loadWebAppConfig();
      configureAuth(config);
      const signedIn = await isSignedIn();
      if (active) {
        setState({ status: signedIn ? 'signedIn' : 'signedOut', config });
      }
    }
    start().catch((error: unknown) => {
      // The details go to the browser console only (no personal data in them).
      console.error(error);
      if (active) setState({ status: 'error' });
    });
    return () => {
      active = false;
    };
  }, []);

  switch (state.status) {
    case 'loading':
      return (
        <main className="screen">
          <p>Loading…</p>
        </main>
      );
    case 'error':
      return (
        <main className="screen">
          <h1>Ramen Shop</h1>
          <p role="alert">
            The app can't start right now. Please try again later.
          </p>
        </main>
      );
    case 'signedOut':
      return (
        <SignInScreen
          stage={state.config.stage}
          onSignedIn={() =>
            setState({ status: 'signedIn', config: state.config })
          }
        />
      );
    case 'signedIn':
      return (
        <SignedInScreen
          config={state.config}
          onSignedOut={() =>
            setState({ status: 'signedOut', config: state.config })
          }
        />
      );
  }
}
