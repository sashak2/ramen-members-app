// Screen 5 "Member's card" for staff, after a good scan (M9.3). Shows what
// POST /staff/scan answered: stamps, ready rewards, today's visit (5b).
// M10.4: the Add stamp button. The Use buttons come in M11, Undo in M12.
import { useRef, useState } from 'react';
import { isSessionEnded, type StaffCard, type StampAnswer } from '../api';
import {
  addStampButton,
  canRetrySameCode,
  lastVisitText,
  resetNote,
  rewardBoxes,
  stampErrorMessage,
  STAMP_MESSAGES,
  stampsLabel,
  visitBanner,
  type ToneMessage,
} from '../staff/scan-texts';
import { newStampId } from '../staff/stamp-id';
import { StaffMessage } from './StaffFrame';

interface Props {
  card: StaffCard;
  /** For "Not set up for this branch". */
  branchName: string;
  /** Sends Add stamp with this stamp id (ScanScreen adds the scan id). */
  addStamp: (stampId: string) => Promise<StampAnswer>;
  /** The sign-in ended (401). */
  onSessionEnded: () => void;
  onScanNext: () => void;
  /** Makes the stamp id (tests pass a fixed one). */
  newId?: () => string;
}

/** Where Add stamp is. */
type StampState =
  | { step: 'ready' }
  | { step: 'adding' }
  | { step: 'added' }
  // canRetry: Try again sends the SAME stamp id (no connection, server error).
  | { step: 'refused'; result: ToneMessage; canRetry: boolean };

export function MemberFound({
  card: scanned,
  branchName,
  addStamp,
  onSessionEnded,
  onScanNext,
  newId = () => newStampId(),
}: Props) {
  // The card shown: the scan's answer, then the stamp's answer.
  const [card, setCard] = useState(scanned);
  const [stamp, setStamp] = useState<StampState>({ step: 'ready' });
  // ONE id per tap, kept for Try again: the server then sees the same stamp,
  // never a second one. useRef: changing it doesn't redraw the screen.
  const stampId = useRef<string | null>(null);

  const banner = stamp.step === 'added' ? null : visitBanner(card);
  const reset = resetNote(card);
  const button = addStampButton(card);
  // The bar's width in percent: 4 of 10 stamps = 40%.
  const percent = Math.round((card.stamps / card.ramenAt) * 100);

  async function onAdd() {
    stampId.current ??= newId();
    setStamp({ step: 'adding' });
    if (!navigator.onLine) {
      setStamp({
        step: 'refused',
        result: { message: STAMP_MESSAGES.offline, tone: 'warn' },
        canRetry: true,
      });
      return;
    }
    try {
      const answer = await addStamp(stampId.current);
      setCard(answer.card);
      setStamp({ step: 'added' });
    } catch (error) {
      if (isSessionEnded(error)) {
        onSessionEnded();
        return;
      }
      // The error's NAME only, like the scan.
      console.error(
        `Stamp error: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      setStamp({
        step: 'refused',
        result: stampErrorMessage(error, branchName),
        // Same rule as the scan: only no connection or a server error.
        canRetry: canRetrySameCode(error),
      });
    }
  }

  return (
    <div className="member-found">
      <div>
        <span className="staff-label">Member found</span>
        <h1>Member’s card</h1>
      </div>

      {banner && <StaffMessage message={banner} tone="warn" />}
      {reset && <StaffMessage message={reset} tone="warn" />}

      <section className="found-stamps" aria-label="Stamps">
        <div className="found-stamps-head">
          <span>Stamps · {card.label}</span>
          {/* Visible "4 / 10"; screen readers hear "4 of 10 stamps". */}
          <span className="found-count" aria-hidden="true">
            {card.stamps}
            <small> / {card.ramenAt}</small>
          </span>
          <span className="sr-only">{stampsLabel(card)}</span>
        </div>
        <div className="found-bar" aria-hidden="true">
          <div style={{ width: `${percent}%` }} />
        </div>
        <span className="found-last">{lastVisitText(card)}</span>
      </section>

      {stamp.step === 'added' ? (
        <div className="stamp-added" role="status">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Stamp added
        </div>
      ) : stamp.step === 'refused' ? (
        <div className="stamp-refused">
          <StaffMessage
            message={stamp.result.message}
            tone={stamp.result.tone}
          />
          {stamp.canRetry && (
            <button
              type="button"
              className="primary add-stamp"
              onClick={() => void onAdd()}
            >
              Try again
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          className="primary add-stamp"
          disabled={button.disabled || stamp.step === 'adding'}
          onClick={() => void onAdd()}
        >
          {stamp.step === 'adding' ? 'Adding stamp…' : button.label}
        </button>
      )}

      {rewardBoxes(card).map((box) => (
        <section key={box.kind} className="found-reward" aria-label={box.title}>
          <strong>{box.title}</strong>
          <span>{box.text}</span>
          {box.nextVisit && (
            <span className="found-locked">Ready from next visit</span>
          )}
        </section>
      ))}

      <div className="staff-spacer" />
      <p className="found-note">
        One stamp per visit. Rewards are ready from the next visit. Every stamp
        is logged. Using rewards and Undo come in later updates of this demo.
      </p>
      <button type="button" className="scan-next" onClick={onScanNext}>
        Scan next member
      </button>
    </div>
  );
}
