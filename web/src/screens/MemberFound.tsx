// Screen 5 "Member's card" for staff, after a good scan (M9.3). Shows what
// POST /staff/scan answered: stamps, ready rewards, today's visit. The Add
// stamp button comes in M10 and the Use buttons in M11, so this step only
// shows; nothing here changes the card.
import type { StaffCard } from '../api';
import {
  lastVisitText,
  resetNote,
  rewardBoxes,
  stampsLabel,
  visitBanner,
} from '../staff/scan-texts';
import { StaffMessage } from './StaffFrame';

interface Props {
  card: StaffCard;
  onScanNext: () => void;
}

export function MemberFound({ card, onScanNext }: Props) {
  const banner = visitBanner(card);
  const reset = resetNote(card);
  // The bar's width in percent: 4 of 10 stamps = 40%.
  const percent = Math.round((card.stamps / card.ramenAt) * 100);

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
        One stamp per visit. Rewards are ready from the next visit. Adding the
        stamp and using rewards come in the next update of this demo.
      </p>
      <button type="button" className="primary wide" onClick={onScanNext}>
        Scan next member
      </button>
    </div>
  );
}
