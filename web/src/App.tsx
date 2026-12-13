import { useEffect, useState } from 'react';
import { configureAuth, isSignedIn } from './auth/sign-in';
import { MESSAGES, type Message } from './auth/messages';
import { loadWebAppConfig, WebAppConfig } from './config';
import { MemberHome } from './screens/MemberHome';
import { SignInScreen } from './screens/SignInScreen';
import { StaffHome } from './screens/StaffHome';
import { StaffSignInScreen } from './screens/StaffSignInScreen';
import { STAFF_MESSAGES } from './staff/staff-texts';

/**
 * Which app to show (M8.3): the member app, or staff mode at /staff. One web
 * app for both (architecture v1): the same sign-in, the same config.json.
 */
export type AppMode = 'member' | 'staff';

/** "/staff" and anything under it (e.g. "/staff/") is staff mode. */
export function appModeFor(pathname: string): AppMode {
  return pathname === '/staff' || pathname.startsWith('/staff/')
    ? 'staff'
    : 'member';
}

// What the app knows right now. A "discriminated union": "status" says which
// case it is, and TypeScript only lets us read "config" when it exists.
type AppState =
  | { status: 'loading' }
  | { status: 'error' }
  // notice: a message for the log in screen, e.g. "Please log in again".
  | { status: 'signedOut'; config: WebAppConfig; notice?: Message }
  | { status: 'signedIn'; config: WebAppConfig };

interface Props {
  /** Left out in the real app: worked out from the address bar. */
  mode?: AppMode;
}

export function App({ mode = appModeFor(window.location.pathname) }: Props) {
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
      if (mode === 'staff') {
        return (
          <StaffSignInScreen
            notice={state.notice}
            onSignedIn={() =>
              setState({ status: 'signedIn', config: state.config })
            }
          />
        );
      }
      return (
        <SignInScreen
          stage={state.config.stage}
          notice={state.notice}
          onSignedIn={() =>
            setState({ status: 'signedIn', config: state.config })
          }
        />
      );
    case 'signedIn':
      if (mode === 'staff') {
        return (
          <StaffHome
            config={state.config}
            onSignedOut={() =>
              setState({ status: 'signedOut', config: state.config })
            }
            onSessionEnded={() =>
              setState({
                status: 'signedOut',
                config: state.config,
                notice: STAFF_MESSAGES.signedOut,
              })
            }
          />
        );
      }
      return (
        <MemberHome
          config={state.config}
          onSignedOut={() =>
            setState({ status: 'signedOut', config: state.config })
          }
          onSessionEnded={() =>
            setState({
              status: 'signedOut',
              config: state.config,
              notice: MESSAGES.signedOut,
            })
          }
        />
      );
  }
}
