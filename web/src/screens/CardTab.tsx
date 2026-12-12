// The Card tab: the member's stamp card (screens 2a–2f) from GET /me/card,
// the "How rewards work" sheet, and the messages from screen 7.
// The QR code comes in M7; until then its place shows a short note.
import { useCallback, useEffect, useState } from 'react';
import { ApiError, getMyCard, type MemberCard } from '../api';
import { SignInError } from '../auth/sign-in';
import {
  NEW_CARD_BANNER,
  nextText,
  resetBanner,
  rewardBanner,
  showToppingTag,
  wasResetMessage,
  type Banner,
} from '../card-texts';
import type { WebAppConfig } from '../config';
import { BrandHeader } from './BrandHeader';
import { RewardsSheet } from './RewardsSheet';

interface Props {
  config: WebAppConfig;
  token: () => Promise<string>;
  fetchFn: typeof fetch;
  /** The sign-in has ended (e.g. after 30 days): back to the log in screen. */
  onSessionEnded: () => void;
}

/** What the tab shows. A discriminated union, like AppState in App.tsx. */
type CardState =
  | { status: 'loading' }
  | { status: 'offline' }
  | { status: 'failed' }
  | { status: 'ready'; card: MemberCard; showResetNotice: boolean };

const OFFLINE: Banner = {
  title: 'You’re offline',
  text: 'Your card needs the internet. Connect, then tap Try again.',
};
const FAILED: Banner = {
  title: 'Something went wrong',
  text: 'We couldn’t load your card. Try again in a minute.',
};

export function CardTab({ config, token, fetchFn, onSessionEnded }: Props) {
  const [state, setState] = useState<CardState>({ status: 'loading' });
  const [helpOpen, setHelpOpen] = useState(false);
  // Bumped by "Try again" (and by coming back online): a new value makes
  // the effect below run again.
  const [attempt, setAttempt] = useState(0);
  // useCallback keeps the SAME function between renders, so it can be used
  // in the effect's dependency list without re-running it every time.
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    async function load() {
      setState({ status: 'loading' });
      if (!navigator.onLine) {
        setState({ status: 'offline' });
        return;
      }
      try {
        const card = await getMyCard(config, await token(), fetchFn);
        if (!active) return;
        setState({
          status: 'ready',
          card,
          showResetNotice: resetNoticeOnce(card),
        });
      } catch (error) {
        if (!active) return;
        if (sessionEnded(error)) {
          onSessionEnded();
          return;
        }
        // The error's name or status only: never the token or card data.
        console.error(
          error instanceof Error
            ? `Card error: ${error.message}`
            : 'Card error',
        );
        setState({ status: navigator.onLine ? 'failed' : 'offline' });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [config, token, fetchFn, onSessionEnded, attempt]);

  // Back online: load again by itself. The 'online' event is sent by the
  // browser when the network comes back.
  useEffect(() => {
    if (state.status !== 'offline') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state.status, retry]);

  const card = state.status === 'ready' ? state.card : null;

  return (
    <>
      <BrandHeader>
        {card && (
          <button
            type="button"
            className="help"
            onClick={() => setHelpOpen(true)}
          >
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
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 17v.5" />
            </svg>
            How rewards work
          </button>
        )}
      </BrandHeader>

      {state.status === 'loading' && (
        <p role="status" className="note">
          Loading your card…
        </p>
      )}
      {(state.status === 'offline' || state.status === 'failed') && (
        <div
          className={`message ${state.status === 'offline' ? 'warn' : 'error'}`}
          role="alert"
        >
          <strong>
            {state.status === 'offline' ? OFFLINE.title : FAILED.title}
          </strong>
          <span>{state.status === 'offline' ? OFFLINE.text : FAILED.text}</span>
          <button type="button" className="primary" onClick={retry}>
            Try again
          </button>
        </div>
      )}

      {state.status === 'ready' && card && (
        <>
          {state.showResetNotice && (
            <div className="message info" role="status">
              <strong>{wasResetMessage(card).title}</strong>
              <span>{wasResetMessage(card).text}</span>
            </div>
          )}
          <TopBanner card={card} />
          <ResetWarning card={card} />
          <section className="panel qr-placeholder">
            <span className="small-muted center">
              Your QR code comes in the next update of this demo.
            </span>
          </section>
          <Stamps card={card} />
        </>
      )}

      {helpOpen && card && (
        <RewardsSheet card={card} onClose={() => setHelpOpen(false)} />
      )}
    </>
  );
}

/** 2e on the day of a free ramen; else the reward banner (2b–2d), if any. */
function TopBanner({ card }: { card: MemberCard }) {
  if (card.newCardToday) {
    return (
      <div className="banner big" role="status">
        <strong>{NEW_CARD_BANNER.title}</strong>
        <span>{NEW_CARD_BANNER.text}</span>
      </div>
    );
  }
  const banner = rewardBanner(card);
  if (!banner) return null; // returning null = draw nothing
  return (
    <div className="banner" role="status">
      <GiftIcon />
      <div className="banner-words">
        <div className="banner-title">
          <strong>{banner.title}</strong>
          {showToppingTag(card) && <span className="tag">+ Free topping</span>}
        </div>
        <span>{banner.text}</span>
      </div>
    </div>
  );
}

function ResetWarning({ card }: { card: MemberCard }) {
  const banner = resetBanner(card);
  if (!banner) return null;
  return (
    <div className="banner amber" role="status">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
      </svg>
      <div className="banner-words">
        <strong>{banner.title}</strong>
        <span>{banner.text}</span>
      </div>
    </div>
  );
}

function Stamps({ card }: { card: MemberCard }) {
  // Array.from({ length: 10 }, (_, i) => i + 1) makes [1, 2, …, 10].
  const slots = Array.from({ length: card.ramenAt }, (_, i) => i + 1);
  return (
    <section className="panel stamps" aria-labelledby="stamps-title">
      <div className="stamps-head">
        <h2 id="stamps-title">
          Stamps <span className="card-label">· {card.label}</span>
        </h2>
        {/* Seen: "3 / 10". Read aloud: "3 of 10 stamps". */}
        <span className="stamp-count" aria-hidden="true">
          {card.stamps}
          <span> / {card.ramenAt}</span>
        </span>
        <span className="sr-only">
          {card.stamps} of {card.ramenAt} stamps
        </span>
      </div>
      {/* The circles only repeat the count, so screen readers skip them. */}
      <ol className="slots" aria-hidden="true">
        {slots.map((n) => {
          const on = n <= card.stamps;
          const reward =
            n === card.toppingAt
              ? 'Topping'
              : n === card.ramenAt
                ? 'Ramen'
                : '';
          return (
            // `key` helps React match list items between renders.
            <li key={n} className="slot">
              <span
                className={`circle${on ? ' on' : ''}${reward ? ' reward' : ''}`}
              >
                {on ? '✓' : n}
              </span>
              <span className="slot-reward">{reward}</span>
            </li>
          );
        })}
      </ol>
      <p className="next">{nextText(card)}</p>
    </section>
  );
}

function GiftIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="8" width="18" height="13" rx="1" />
      <path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1s6 1 6 1c2-4 6-4 6-1s-6 1-6 1" />
    </svg>
  );
}

/** True when the sign-in has ended: no token any more, or the API says 401. */
function sessionEnded(error: unknown): boolean {
  return (
    (error instanceof SignInError && error.code === 'SIGNED_OUT') ||
    (error instanceof ApiError && error.status === 401)
  );
}

// "Your card was reset" shows ONCE (screen 7). The member API can't save
// that it was seen (it's read-only), so this phone remembers it. The flag
// holds no personal data, and it's cleared once the card is no longer
// "reset" (after the next stamp), so a later reset shows the message again.
const RESET_SEEN_KEY = 'ramen.resetNoticeSeen';

function resetNoticeOnce(card: MemberCard): boolean {
  try {
    if (card.wasReset === null) {
      localStorage.removeItem(RESET_SEEN_KEY);
      return false;
    }
    if (localStorage.getItem(RESET_SEEN_KEY) !== null) return false;
    localStorage.setItem(RESET_SEEN_KEY, '1');
    return true;
  } catch {
    // Storage can be blocked (some private modes): then show it every time,
    // which is better than never.
    return card.wasReset !== null;
  }
}
