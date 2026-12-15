// Screen 4 "Scan member QR" (M8.3, camera since M9.3, Add stamp since M10.4). The chip at the top
// shows who is signed in and the tablet's branch ("Aki · Branch 1"); tapping
// it changes the branch (8b). The camera reads a QR code, the text is sent
// to POST /staff/scan, and the answer is screen 5 (the member's card) or a
// message (8c).
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import {
  addStamp,
  isSessionEnded,
  scanMemberQr,
  type ScannedCard,
} from '../api';
import type { Message } from '../auth/messages';
import type { WebAppConfig } from '../config';
import {
  canRetrySameCode,
  scanErrorMessage,
  SCAN_MESSAGES,
  type ToneMessage,
} from '../staff/scan-texts';
import { chipLabel } from '../staff/staff-texts';
import type { ReadVideo } from './CameraView';
import { MemberFound } from './MemberFound';
import { StaffMessage } from './StaffFrame';

interface Props {
  config: WebAppConfig;
  displayName: string;
  /** The tablet's branch, e.g. br1 / "Branch 1". */
  branchId: string;
  branchName: string;
  /** Set when the tablet's branch isn't one of this person's (8c). */
  problem: Message | null;
  /** The staff member's access token (fresh each time). */
  token: () => Promise<string>;
  onChangeBranch: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  /** The sign-in ended (401): back to sign-in with a notice. */
  onSessionEnded: () => void;
  fetchFn?: typeof fetch;
  /** Camera fakes for tests (see CameraView). */
  media?: Pick<MediaDevices, 'getUserMedia'>;
  readVideo?: ReadVideo;
}

// The camera code (CameraView + jsQR, about 50 KB compressed) is loaded only
// when a scan screen first needs it: `lazy` + a dynamic `import()` makes Vite
// put it in its own file, so members' phones never download or run it.
// (`.then(...)` because lazy() wants the component as the module's default.)
const CameraView = lazy(() =>
  import('./CameraView').then((module) => ({ default: module.CameraView })),
);

/** Where the scan is. A discriminated union, like StaffState. */
type ScanState =
  | { step: 'camera' }
  | { step: 'checking' }
  | { step: 'found'; card: ScannedCard }
  // retryText: the code to send again with Try again (only when sending it
  // again can help: no connection, or our server failed before checking).
  | { step: 'refused'; result: ToneMessage; retryText: string | null };

export function ScanScreen({
  config,
  displayName,
  branchId,
  branchName,
  problem,
  token,
  onChangeBranch,
  onSignOut,
  signingOut,
  onSessionEnded,
  fetchFn = fetch,
  media,
  readVideo,
}: Props) {
  const [state, setState] = useState<ScanState>({ step: 'camera' });
  // The last text the camera gave us. The camera sees the same code many
  // times a second, and again after "Scan again": a code we already sent is
  // ignored, so it is never sent twice by accident (the server would answer
  // "already used"). useRef: kept between renders, changing it draws nothing.
  const lastText = useRef<string | null>(null);

  const check = useCallback(
    async (text: string) => {
      setState({ step: 'checking' });
      if (!navigator.onLine) {
        setState({
          step: 'refused',
          result: { message: SCAN_MESSAGES.offline, tone: 'warn' },
          retryText: text,
        });
        return;
      }
      try {
        const card = await scanMemberQr(
          config,
          await token(),
          { token: text, branchId },
          fetchFn,
        );
        setState({ step: 'found', card });
      } catch (error) {
        if (isSessionEnded(error)) {
          onSessionEnded();
          return;
        }
        // The error's NAME only: never the scanned text (it's the member's code).
        console.error(
          `Scan error: ${error instanceof Error ? error.name : 'unknown'}`,
        );
        setState({
          step: 'refused',
          result: scanErrorMessage(error, branchName),
          retryText: canRetrySameCode(error) ? text : null,
        });
      }
    },
    [config, token, branchId, branchName, fetchFn, onSessionEnded],
  );

  const onRead = useCallback(
    (text: string) => {
      if (text === lastText.current) return;
      lastText.current = text;
      void check(text);
    },
    [check],
  );

  const scanAgain = () => setState({ step: 'camera' });
  // A plain const: TypeScript keeps knowing it isn't null inside onClick.
  const retryText = state.step === 'refused' ? state.retryText : null;

  // Screen 5: the member's card replaces the whole scan screen.
  if (state.step === 'found') {
    return (
      <div className="staff-page">
        <main className="screen staff scan">
          <MemberFound
            card={state.card}
            branchName={branchName}
            // Add stamp sends the scan's id, the tablet's branch and the
            // tap's stamp id; a fresh access token each time.
            addStamp={async (stampId) =>
              addStamp(
                config,
                await token(),
                { scanId: state.card.scanId, branchId, stampId },
                fetchFn,
              )
            }
            onSessionEnded={onSessionEnded}
            onScanNext={scanAgain}
          />
        </main>
      </div>
    );
  }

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

        {problem ? (
          // The tablet's branch isn't yours: no camera until it's changed.
          <>
            <StaffMessage message={problem} tone="error" />
            <div className="camera off">
              <span className="camera-note">
                Change this tablet’s branch to scan.
              </span>
            </div>
          </>
        ) : state.step === 'camera' ? (
          // Suspense shows its fallback while the camera file is loading.
          <Suspense
            fallback={
              <div className="camera">
                <span className="camera-note" role="status">
                  Starting the camera…
                </span>
              </div>
            }
          >
            <CameraView onRead={onRead} media={media} readVideo={readVideo} />
          </Suspense>
        ) : state.step === 'checking' ? (
          <div className="camera">
            <span className="camera-note" role="status">
              Checking the code…
            </span>
          </div>
        ) : (
          <div className="scan-refused">
            <StaffMessage
              message={state.result.message}
              tone={state.result.tone}
            />
            {retryText !== null && (
              <button
                type="button"
                className="primary wide"
                // Sends the SAME code again (it was never checked).
                onClick={() => void check(retryText)}
              >
                Try again
              </button>
            )}
            <button
              type="button"
              className={retryText === null ? 'primary wide' : 'quiet'}
              onClick={scanAgain}
            >
              Scan again
            </button>
          </div>
        )}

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
