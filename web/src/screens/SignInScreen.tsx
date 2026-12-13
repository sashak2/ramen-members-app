// Screen 1 "Log in with an email code" (M5.3), from the App screens design.
// Step 1: email → "Send me a code". Step 2: the code → "Log in".
// The form itself is CodeSignInForm (shared with staff sign-in since M8.3).
import { useState } from 'react';
import type { Stage } from '../config';
import type { Message } from '../auth/messages';
import { CodeSignInForm, realFlow, type SignInFlow } from './CodeSignInForm';
import { PrivacySheet } from './PrivacySheet';

// Re-exported, so code that imported it from here keeps working.
export type { SignInFlow };

interface Props {
  stage: Stage;
  onSignedIn: () => void;
  /** A message to show first, e.g. "Please log in again" (screen 7). */
  notice?: Message;
  flow?: SignInFlow;
}

export function SignInScreen({
  stage,
  onSignedIn,
  notice,
  flow = realFlow,
}: Props) {
  const [privacyOpen, setPrivacyOpen] = useState(false);

  return (
    <main className="screen sign-in">
      <header className="brand">
        <img src="/icon.svg" alt="" width="48" height="48" />
        <div>
          <span className="brand-name">Ramen Shop</span>
          <span className="brand-sub">Members</span>
        </div>
      </header>

      <h1>
        Collect stamps.
        <br />
        Eat free ramen.
      </h1>
      <p className="lead">
        One stamp per visit. <strong>5 stamps</strong> = a free topping.{' '}
        <strong>10 stamps</strong> = a free bowl of ramen.
      </p>

      <CodeSignInForm
        onSignedIn={onSignedIn}
        flow={flow}
        startMessage={notice}
        emailLabel="Email address"
        signInLabel="Log in"
        emailNote={
          <>
            <div className="privacy-note">
              <span>
                We use your email only to send your login code. No ads, no spam.
              </span>
              <span>
                We keep your stamps and the day and branch of each visit to run
                your card. You can delete everything anytime in Account.
              </span>
              <button
                type="button"
                className="link"
                onClick={() => setPrivacyOpen(true)}
              >
                Privacy details
              </button>
            </div>
            <span className="demo-note">
              Demo app{stage === 'dev' ? ' (dev)' : ''}: test data only. Your
              card may be reset.
            </span>
          </>
        }
      />

      {privacyOpen && <PrivacySheet onClose={() => setPrivacyOpen(false)} />}
    </main>
  );
}
