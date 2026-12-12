// Screen 1 "Log in with an email code" (M5.3), from the App screens design.
// Step 1: email → "Send me a code". Step 2: the code → "Log in".
import { FormEvent, useState } from 'react';
import type { Stage } from '../config';
import { Message, MESSAGES, messageFor } from '../auth/messages';
import {
  cleanCode,
  CODE_LENGTH,
  CodeStep,
  confirmCode,
  looksLikeEmail,
  normalizeEmail,
  sendCode,
} from '../auth/sign-in';
import { PrivacySheet } from './PrivacySheet';

/** The two sign-in calls. The app uses the real ones; tests pass fakes. */
export interface SignInFlow {
  sendCode: typeof sendCode;
  confirmCode: typeof confirmCode;
}

const realFlow: SignInFlow = { sendCode, confirmCode };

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
  notice: startNotice,
  flow = realFlow,
}: Props) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  // null = step 1 (email). A CodeStep = step 2 (we sent a code).
  const [codeStep, setCodeStep] = useState<CodeStep | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Message | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  // The start message stays until the member does something.
  const [startMessage, setStartMessage] = useState(startNotice ?? null);

  /**
   * Runs one call to Cognito: the buttons are off while it runs (no double
   * taps), and an error becomes a message on the screen.
   */
  async function run(work: () => Promise<void>): Promise<void> {
    setProblem(null);
    setNotice(null);
    setStartMessage(null);
    // navigator.onLine is false when the phone has no network at all;
    // checking first avoids Amplify's retries (several seconds).
    if (!navigator.onLine) {
      setProblem(MESSAGES.offline);
      return;
    }
    setBusy(true);
    try {
      await work();
    } catch (error) {
      console.error(errorNameOnly(error));
      setProblem(messageFor(error));
    } finally {
      setBusy(false);
    }
  }

  function onSendCode(event: FormEvent) {
    event.preventDefault(); // a form would otherwise reload the page
    const cleaned = normalizeEmail(email);
    if (!looksLikeEmail(cleaned)) {
      setProblem(MESSAGES.badEmail);
      return;
    }
    void run(async () => {
      setCodeStep(await flow.sendCode(cleaned));
      setCode('');
    });
  }

  function onLogIn(event: FormEvent) {
    event.preventDefault();
    if (!codeStep) return;
    const length = CODE_LENGTH[codeStep.kind];
    if (cleanCode(code).length !== length) {
      setProblem({
        title: 'Enter the whole code',
        text: `The code in the email has ${length} digits.`,
      });
      return;
    }
    void run(async () => {
      const result = await flow.confirmCode(codeStep, code);
      if (result.status === 'SIGNED_IN') {
        onSignedIn();
        return;
      }
      // Email confirmed, and a sign-in code was sent (see confirmCode).
      setCodeStep(result.step);
      setCode('');
      setNotice('Your email is confirmed. We sent you a sign-in code.');
    });
  }

  function onNewCode() {
    if (!codeStep) return;
    void run(async () => {
      setCodeStep(await flow.sendCode(codeStep.email));
      setCode('');
      setNotice('We sent you a new code.');
    });
  }

  function onDifferentEmail() {
    setCodeStep(null);
    setCode('');
    setProblem(null);
    setNotice(null);
  }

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

      {startMessage && (
        <div className="message info" role="status">
          <strong>{startMessage.title}</strong>
          <span>{startMessage.text}</span>
        </div>
      )}
      {problem && (
        <div className="message error" role="alert">
          <strong>{problem.title}</strong>
          <span>{problem.text}</span>
        </div>
      )}
      {notice && (
        <div className="message info" role="status">
          <span>{notice}</span>
        </div>
      )}

      {codeStep === null ? (
        <form className="stack" onSubmit={onSendCode} noValidate>
          <label htmlFor="email">Email address</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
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
            Demo app{stage === 'dev' ? ' (dev)' : ''}: test data only. Your card
            may be reset.
          </span>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Sending…' : 'Send me a code'}
          </button>
        </form>
      ) : (
        <form className="stack" onSubmit={onLogIn} noValidate>
          <label htmlFor="code">Enter the code from your email</label>
          <span className="hint">{codeHint(codeStep)}</span>
          <input
            id="code"
            className="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={'•'.repeat(CODE_LENGTH[codeStep.kind])}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Checking…' : 'Log in'}
          </button>
          <button
            type="button"
            className="quiet"
            onClick={onNewCode}
            disabled={busy}
          >
            Send a new code
          </button>
          <button
            type="button"
            className="quiet"
            onClick={onDifferentEmail}
            disabled={busy}
          >
            Use a different email
          </button>
        </form>
      )}

      {privacyOpen && <PrivacySheet onClose={() => setPrivacyOpen(false)} />}
    </main>
  );
}

/** "We sent an 8-digit code to …. It works for 15 minutes." as ONE string. */
function codeHint(step: CodeStep): string {
  const length = CODE_LENGTH[step.kind];
  const article = length === 8 ? 'an' : 'a'; // "an eight", "a six"
  // A sign-up code lasts longer (Cognito: 24 hours), so no time for it.
  const time = step.kind === 'SIGN_IN' ? ' It works for 15 minutes.' : '';
  return `We sent ${article} ${length}-digit code to ${step.email}.${time}`;
}

/** Only the error's name goes to the console (its message may hold the email). */
function errorNameOnly(error: unknown): string {
  return `Sign-in error: ${error instanceof Error ? error.name : 'unknown'}`;
}
