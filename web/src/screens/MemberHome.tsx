// The signed-in part of the app: the Card and Account tabs with the tab bar
// at the bottom. Replaces the temporary "You're logged in" screen (M5.3).
import { useEffect, useState } from 'react';
import type { WebAppConfig } from '../config';
import { accessToken, signedInEmail, signOut } from '../auth/sign-in';
import { AccountTab } from './AccountTab';
import { CardTab } from './CardTab';
import { TabBar, type Tab } from './TabBar';

/** What the member screens need from sign-in. Tests pass fakes. */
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

export function MemberHome({
  config,
  onSignedOut,
  session = realSession,
  fetchFn = fetch,
}: Props) {
  // A new sign-in or a reload always opens on the Card tab: it's what the
  // member shows at the counter.
  const [tab, setTab] = useState<Tab>('card');
  const [email, setEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Read the email once here (not in the Account tab), so switching tabs
  // doesn't ask Amplify again each time.
  useEffect(() => {
    let active = true;
    session.email().then(
      (value) => active && setEmail(value),
      () => active && setEmail(null),
    );
    return () => {
      active = false;
    };
  }, [session]);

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
    <div className="member">
      <main className="member-content">
        {/* Only the open tab is drawn. `&&` shows the right side only when
            the left side is true. */}
        {tab === 'card' && (
          <CardTab config={config} token={session.token} fetchFn={fetchFn} />
        )}
        {tab === 'account' && (
          <AccountTab
            email={email}
            signingOut={signingOut}
            onSignOut={onSignOut}
          />
        )}
      </main>
      <TabBar current={tab} onChange={setTab} />
    </div>
  );
}
