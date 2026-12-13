// The QR part of the Card tab (M7): a new signed code from GET /me/qr,
// replaced every `refreshSeconds` (30 s with qrSeconds = 60).
//
// Timing uses only "seconds since this phone received the code", never the
// expiry time in the answer: that is the server's clock, and a phone's clock
// can be minutes off. The staff scan (M9) checks the real expiry.
//
// - Refresh fails, but the code on screen is still young enough: keep it
//   and try again in 5 seconds (a short network hiccup goes unnoticed).
// - Refresh fails and the code is too old: hide it, show a message.
// - Screen hidden (phone locked, other app): stop asking; ask at once when
//   the screen is shown again.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getMyQr, isSessionEnded, type MemberQr } from '../api';
import type { WebAppConfig } from '../config';
import { QrCode } from './QrCode';

/** How soon to try again after a failed refresh while the old code is fine. */
export const QR_RETRY_MS = 5_000;

interface Props {
  config: WebAppConfig;
  token: () => Promise<string>;
  fetchFn: typeof fetch;
  onSessionEnded: () => void;
}

type QrState =
  | { status: 'loading' }
  | { status: 'ready'; token: string }
  | { status: 'offline' }
  | { status: 'failed' };

/** A code we showed, and when this phone received it (its own clock). */
interface Shown extends MemberQr {
  receivedAt: number;
}

/**
 * A code can be shown until twice its refresh time (= qrSeconds, or 1 s
 * less when qrSeconds is odd), counted on this phone's clock.
 */
function stillUsable(shown: Shown | null, now: number): shown is Shown {
  return (
    shown !== null && now < shown.receivedAt + 2 * shown.refreshSeconds * 1000
  );
}

export function QrPanel({ config, token, fetchFn, onSessionEnded }: Props) {
  const [state, setState] = useState<QrState>({ status: 'loading' });
  // A new number = load again (timer, Try again, back online, screen shown).
  const [attempt, setAttempt] = useState(0);
  const next = useCallback(() => setAttempt((n) => n + 1), []);
  const [visible, setVisible] = useState(
    () => document.visibilityState !== 'hidden',
  );
  // useRef: a box that keeps a value between renders WITHOUT causing a new
  // render when it changes. The last good code lives here, so the effect
  // can read it without depending on it.
  const shown = useRef<Shown | null>(null);

  // Listen for the screen being hidden or shown again.
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!visible) return; // hidden: no timer, no requests
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Back after a while (e.g. phone unlocked): an expired code must not
    // show while the new one loads.
    if (!stillUsable(shown.current, Date.now())) {
      shown.current = null;
      setState({ status: 'loading' });
    }

    async function load() {
      try {
        const qr = await getMyQr(config, await token(), fetchFn);
        if (!active) return;
        shown.current = { ...qr, receivedAt: Date.now() };
        setState({ status: 'ready', token: qr.token });
        timer = setTimeout(next, qr.refreshSeconds * 1000);
      } catch (error) {
        if (!active) return;
        if (isSessionEnded(error)) {
          onSessionEnded();
          return;
        }
        // The message only (field names or a status): never the code.
        console.error(
          error instanceof Error ? `QR error: ${error.message}` : 'QR error',
        );
        if (stillUsable(shown.current, Date.now())) {
          timer = setTimeout(next, QR_RETRY_MS); // keep the code, try again
        } else {
          shown.current = null;
          setState({ status: navigator.onLine ? 'failed' : 'offline' });
        }
      }
    }

    void load();
    // Cleanup: stop the timer and ignore a late answer when the effect runs
    // again or the tab closes.
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [config, token, fetchFn, onSessionEnded, attempt, visible, next]);

  // Back online after the "offline" message: load by itself.
  useEffect(() => {
    if (state.status !== 'offline') return;
    window.addEventListener('online', next);
    return () => window.removeEventListener('online', next);
  }, [state.status, next]);

  return (
    <section className="panel qr-panel" aria-label="Your QR code">
      {state.status === 'ready' && (
        <>
          <QrCode text={state.token} label="Member QR code" />
          <span className="qr-caption">Show this when you order</span>
        </>
      )}
      {state.status === 'loading' && (
        <p role="status" className="qr-box">
          Loading your QR code…
        </p>
      )}
      {(state.status === 'offline' || state.status === 'failed') && (
        <div className="qr-box" role="alert">
          <strong>
            {state.status === 'offline'
              ? 'You’re offline'
              : 'Your QR code didn’t load'}
          </strong>
          <span>
            {state.status === 'offline'
              ? 'Your QR code needs the internet. Connect, then tap Try again.'
              : 'Try again in a minute.'}
          </span>
          <button type="button" className="primary" onClick={next}>
            Try again
          </button>
        </div>
      )}
    </section>
  );
}
