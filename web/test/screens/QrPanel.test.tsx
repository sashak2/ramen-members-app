// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebAppConfig } from '../../src/config';
import { QrCode } from '../../src/screens/QrCode';
import { QR_RETRY_MS, QrPanel } from '../../src/screens/QrPanel';
import { makeQr } from '../card-fixture';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};
const token = async () => 'access-token';
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // A fake clock: setTimeout and Date only move when the test says so.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-12-12T10:11:00Z'));
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Answer = ReturnType<typeof makeQr> | number | 'network';

/**
 * A fetch that gives these answers in order (the last one repeats):
 * a QR answer, an HTTP status, or 'network' (no connection).
 */
function qrFetch(...answers: Answer[]) {
  let i = 0;
  return vi.fn<typeof fetch>(async () => {
    const answer = answers[Math.min(i, answers.length - 1)];
    i += 1;
    if (answer === 'network') throw new TypeError('Failed to fetch');
    if (typeof answer === 'number') {
      return new Response('{"error":"X"}', { status: answer });
    }
    return new Response(JSON.stringify(answer), { status: 200 });
  });
}

function renderQr(fetchFn: typeof fetch, onSessionEnded = () => {}) {
  render(
    <QrPanel
      config={CONFIG}
      token={token}
      fetchFn={fetchFn}
      onSessionEnded={onSessionEnded}
    />,
  );
}

/** Moves the fake clock on and lets React finish what that started. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/**
 * Moves the clock on 1 second at a time. Inside one act() React holds back
 * state updates until the act ends, so one big jump would run a 30 s refresh
 * at the END of the jump. Small steps behave like real time.
 */
async function waitSeconds(seconds: number) {
  for (let s = 0; s < seconds; s += 1) await wait(1000);
}

/** The dark squares of the code on screen ('' when none is shown). */
const drawn = () =>
  document.querySelector('.qr-code path')?.getAttribute('d') ?? '';

const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};

it('shows "Loading", then the code from GET /me/qr with the access token', async () => {
  const fetchFn = qrFetch(makeQr(1));
  renderQr(fetchFn);
  expect(screen.getByText('Loading your QR code…')).toBeTruthy();
  await wait(0);
  expect(screen.getByRole('img', { name: 'Member QR code' })).toBeTruthy();
  expect(screen.getByText('Show this when you order')).toBeTruthy();
  expect(screen.queryByText('Loading your QR code…')).toBeNull();
  expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/qr', {
    headers: { authorization: 'Bearer access-token' },
    cache: 'no-store',
  });
});

it('gets a new code every refreshSeconds (30 s), not sooner', async () => {
  const fetchFn = qrFetch(makeQr(1), makeQr(2), makeQr(3));
  renderQr(fetchFn);
  await wait(0);
  const first = drawn();
  expect(first).not.toBe('');

  await wait(29_999);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(drawn()).toBe(first);

  await wait(1);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(drawn()).not.toBe(first);

  await wait(30_000);
  expect(fetchFn).toHaveBeenCalledTimes(3);
});

it("follows the answer's refreshSeconds (CONFIG qrSeconds 90 → 45 s)", async () => {
  const fetchFn = qrFetch(makeQr(1, 45), makeQr(2, 45));
  renderQr(fetchFn);
  await wait(44_999);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  await wait(1);
  expect(fetchFn).toHaveBeenCalledTimes(2);
});

it('a failed refresh keeps the young code and tries again in 5 s', async () => {
  const fetchFn = qrFetch(makeQr(1), 'network', makeQr(2));
  renderQr(fetchFn);
  await wait(0);
  const first = drawn();

  await wait(30_000); // refresh fails
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(drawn()).toBe(first); // still shown, no message
  expect(screen.queryByRole('alert')).toBeNull();

  await wait(QR_RETRY_MS - 1);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  await wait(1);
  expect(fetchFn).toHaveBeenCalledTimes(3);
  expect(drawn()).not.toBe(first);
});

it('hides the code once it is too old (60 s) and says so; Try again works', async () => {
  const fetchFn = qrFetch(
    makeQr(1),
    500,
    500,
    500,
    500,
    500,
    500,
    500,
    makeQr(2),
  );
  renderQr(fetchFn);
  await wait(0);

  // Refresh at 30 s, then a retry every 5 s (35, 40 … 55): all fail.
  await waitSeconds(59);
  expect(fetchFn).toHaveBeenCalledTimes(7);
  expect(drawn()).not.toBe(''); // still young enough to show
  // The retry at 60 s fails too, and now the code is 60 s old: hidden.
  await waitSeconds(1);
  expect(fetchFn).toHaveBeenCalledTimes(8);
  expect(drawn()).toBe('');
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain('Your QR code didn’t load');

  // No more automatic tries once the message shows.
  const calls = fetchFn.mock.calls.length;
  await wait(60_000);
  expect(fetchFn).toHaveBeenCalledTimes(calls);

  // fireEvent, not userEvent: userEvent waits on timers, and this test's
  // clock only moves when we move it.
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await wait(0);
  expect(drawn()).not.toBe('');
});

it('first load fails: a message at once, logging no token or code', async () => {
  const fetchFn = qrFetch(500);
  renderQr(fetchFn);
  await wait(0);
  expect(screen.getByRole('alert').textContent).toContain(
    'Try again in a minute.',
  );
  expect(errors).toHaveBeenCalledWith('QR error: API answered HTTP 500');
  expect(JSON.stringify(errors.mock.calls)).not.toContain('access-token');
});

it('a broken answer is an error (never a junk code), naming fields only', async () => {
  const fetchFn = qrFetch({ ...makeQr(1), token: 'https://evil.example/' });
  renderQr(fetchFn);
  await wait(0);
  expect(drawn()).toBe('');
  expect(errors).toHaveBeenCalledWith(
    'QR error: GET /me/qr answered bad fields: token',
  );
  expect(JSON.stringify(errors.mock.calls)).not.toContain('evil');
});

it('offline: says so, then loads by itself when the network comes back', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const fetchFn = qrFetch('network', makeQr(1));
  renderQr(fetchFn);
  await wait(0);
  expect(screen.getByRole('alert').textContent).toContain('You’re offline');

  online.mockReturnValue(true);
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  await wait(0);
  expect(drawn()).not.toBe('');
});

it('a 401 means the sign-in ended: tells the app, shows no error', async () => {
  const onSessionEnded = vi.fn();
  renderQr(qrFetch(401), onSessionEnded);
  await wait(0);
  expect(onSessionEnded).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('stops asking while the screen is hidden, and asks at once when shown', async () => {
  const fetchFn = qrFetch(makeQr(1), makeQr(2));
  renderQr(fetchFn);
  await wait(0);

  setVisibility('hidden');
  await wait(10 * 60_000); // phone locked for 10 minutes
  expect(fetchFn).toHaveBeenCalledTimes(1);

  setVisibility('visible');
  // The old code is long expired: "Loading", never the old code.
  expect(drawn()).toBe('');
  expect(screen.getByText('Loading your QR code…')).toBeTruthy();
  await wait(0);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(drawn()).not.toBe('');
});

it('a short look away keeps the young code on screen while the new one loads', async () => {
  const fetchFn = qrFetch(makeQr(1), makeQr(2));
  renderQr(fetchFn);
  await wait(0);
  const first = drawn();
  setVisibility('hidden');
  await wait(10_000);
  setVisibility('visible');
  expect(drawn()).toBe(first); // no "Loading" flash
  await wait(0);
  expect(fetchFn).toHaveBeenCalledTimes(2);
});

it('hidden and shown again: the old refresh timer is stopped (no extra call)', async () => {
  const fetchFn = qrFetch(makeQr(1), makeQr(2), makeQr(3));
  renderQr(fetchFn);
  await wait(0); // call 1 at 0 s, next refresh planned for 30 s
  await waitSeconds(10);
  setVisibility('hidden');
  await waitSeconds(2);
  setVisibility('visible'); // call 2 at 12 s, next planned for 42 s
  await wait(0);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  await waitSeconds(29); // 41 s: the old 30 s timer must not have fired
  expect(fetchFn).toHaveBeenCalledTimes(2);
  await waitSeconds(1); // 42 s
  expect(fetchFn).toHaveBeenCalledTimes(3);
});

it('an answer that arrives after the screen was hidden is ignored', async () => {
  // A fetch we answer by hand, later.
  let answer: (response: Response) => void = () => {};
  const fetchFn = vi.fn<typeof fetch>(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
  renderQr(fetchFn);
  await wait(0);
  setVisibility('hidden'); // phone locked while the code is on its way
  await act(async () => {
    answer(new Response(JSON.stringify(makeQr(1)), { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(drawn()).toBe(''); // not drawn, no refresh timer started
  await waitSeconds(60);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

it('stops its timer when the tab closes', async () => {
  const fetchFn = qrFetch(makeQr(1));
  renderQr(fetchFn);
  await wait(0);
  cleanup(); // the Card tab is left (e.g. Account tab)
  await wait(120_000);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

it('QrCode: a 102-character token is a 41 × 41 code plus a 4-square border', () => {
  render(<QrCode text={makeQr(1).token} label="Member QR code" />);
  expect(makeQr(1).token).toHaveLength(102);
  const svg = screen.getByRole('img', { name: 'Member QR code' });
  expect(svg.getAttribute('viewBox')).toBe('0 0 49 49');
  // The three big corner squares (7 × 7) start at the border.
  expect(drawn().startsWith('M4 4h1v1h-1z')).toBe(true);
});
