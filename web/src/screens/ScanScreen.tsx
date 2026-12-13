// Screen 4 "Scan member QR" (M8.3: without the camera yet). The chip at the
// top shows who is signed in and the tablet's branch ("Aki · Branch 1");
// tapping it changes the branch (8b). The camera and POST /staff/scan come
// in M9.
import type { Message } from '../auth/messages';
import { chipLabel } from '../staff/staff-texts';
import { StaffMessage } from './StaffFrame';

interface Props {
  displayName: string;
  /** The tablet's branch name, e.g. "Branch 1". */
  branchName: string;
  /** Set when the tablet's branch isn't one of this person's (8c). */
  problem: Message | null;
  onChangeBranch: () => void;
  onSignOut: () => void;
  signingOut: boolean;
}

export function ScanScreen({
  displayName,
  branchName,
  problem,
  onChangeBranch,
  onSignOut,
  signingOut,
}: Props) {
  return (
    <div className="staff-page">
      <main className="screen staff scan">
        <header className="scan-head">
          <div>
            <span className="staff-label">Staff mode</span>
            <h1>Scan member QR</h1>
          </div>
          <button
            type="button"
            className="staff-chip"
            aria-label={`${displayName} at ${branchName}. Change branch`}
            onClick={onChangeBranch}
          >
            {chipLabel(displayName, branchName)}
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6 9l6 6 6-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </header>

        {problem && <StaffMessage message={problem} tone="error" />}

        {/* The camera view (M9). For now a frame with a note, no fake camera. */}
        <div className={problem ? 'camera off' : 'camera'}>
          <div className="camera-frame" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <span className="camera-note">
            {problem
              ? 'Change this tablet’s branch to scan.'
              : 'The camera scanner comes in the next update of this demo.'}
          </span>
        </div>

        <div className="scan-foot">
          <span>No QR (phone dead or offline)? No stamp this visit.</span>
          <span className="small">
            Scan when you take the order, so rewards go into it. Only staff
            accounts can add stamps.
          </span>
          <button
            type="button"
            className="quiet"
            onClick={onSignOut}
            disabled={signingOut}
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </main>
    </div>
  );
}
