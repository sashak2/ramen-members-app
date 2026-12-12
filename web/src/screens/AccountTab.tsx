// The Account tab (screen 6 in the App screens design): who is signed in,
// "How we use your data", Sign out and Delete my data.
// The design's "We only store your email address." is left out on purpose
// (decided 2026-12-11): we also keep stamps, rewards and visits, so it
// wasn't fully true. The privacy sheet says exactly what we keep.
import { useState } from 'react';
import { maskEmail } from '../auth/sign-in';
import { BrandHeader } from './BrandHeader';
import { PrivacySheet } from './PrivacySheet';

interface Props {
  /** null while it loads, or if it couldn't be read. */
  email: string | null;
  signingOut: boolean;
  onSignOut: () => void;
}

export function AccountTab({ email, signingOut, onSignOut }: Props) {
  const [privacyOpen, setPrivacyOpen] = useState(false);

  return (
    <>
      <BrandHeader />

      <section className="panel signed-in-as">
        <span className="small-muted">Signed in as</span>
        {/* Only the masked email is ever shown (privacy plan). */}
        <span className="email">{email ? maskEmail(email) : '…'}</span>
      </section>

      <section className="panel list">
        <button
          type="button"
          className="row"
          onClick={() => setPrivacyOpen(true)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
          </svg>
          <span className="row-label">How we use your data</span>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
        <button
          type="button"
          className="row"
          onClick={onSignOut}
          disabled={signingOut}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />
          </svg>
          <span className="row-label">
            {signingOut ? 'Signing out…' : 'Sign out'}
          </span>
        </button>
      </section>

      <div className="grow" />

      {/* Delete my data comes in M13. Until then the button is off, and the
          text under it says why. A disabled button can't get focus (Tab
          skips it), so the reason is plain text right after it, which
          screen readers read in order; aria-describedby links the two too. */}
      <section className="delete-area">
        <button
          type="button"
          className="danger wide"
          disabled
          aria-describedby="delete-note"
        >
          Delete my data
        </button>
        <span id="delete-note" className="small-muted center">
          Coming soon. It will delete your email, stamp card and rewards. You’ll
          confirm with a code first.
        </span>
      </section>

      {privacyOpen && <PrivacySheet onClose={() => setPrivacyOpen(false)} />}
    </>
  );
}
