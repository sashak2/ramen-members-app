// "How rewards work" (the sheet on screens 2a–2f), from the App screens
// design. The numbers come from the API (CONFIG), so the sheet always says
// what the shop's rules really are.
import type { MemberCard } from '../api';
import { warningLead } from '../card-texts';

interface Props {
  card: MemberCard;
  onClose: () => void;
}

export function RewardsSheet({ card, onClose }: Props) {
  return (
    <div className="sheet-backdrop">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rewards-title"
      >
        <h2 id="rewards-title">How rewards work</h2>
        <ul className="sheet-list">
          <li>Show your card when you order. You get one stamp per visit.</li>
          <li>
            <strong>{card.toppingAt} stamps:</strong> a free topping, ready from
            your next visit. It doesn’t use up your stamps.
          </li>
          <li>
            <strong>{card.ramenAt} stamps:</strong> a free bowl of ramen on your
            next visit. That visit gets no stamp, and a new card starts.
          </li>
          <li>
            Haven’t used your topping by then? Add it to your free ramen. It
            ends when the new card starts.
          </li>
          <li>
            <strong>No visit for {card.cardInactiveDays} days?</strong> Your
            card starts again from 0, and unused rewards end. Your card shows
            the date {warningLead(card.resetWarningDays)} before.
          </li>
        </ul>
        <button type="button" className="primary" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </div>
  );
}
