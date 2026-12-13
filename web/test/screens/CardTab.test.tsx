// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MemberCard } from '../../src/api';
import { SignInError } from '../../src/auth/sign-in';
import type { WebAppConfig } from '../../src/config';
import { CardTab } from '../../src/screens/CardTab';
import { cardFetch, makeCard } from '../card-fixture';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

// Stable functions (made once), like the real ones.
const token = async () => 'access-token';
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setOnline(true);
});

/** Pretends the phone is on- or offline (navigator.onLine is read-only). */
function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

function renderCard(
  fetchFn: typeof fetch,
  extra: { onSessionEnded?: () => void; token?: () => Promise<string> } = {},
) {
  render(
    <CardTab
      config={CONFIG}
      token={extra.token ?? token}
      fetchFn={fetchFn}
      onSessionEnded={extra.onSessionEnded ?? (() => {})}
    />,
  );
  return userEvent.setup();
}

/** Renders a card and waits until it's on screen. */
async function showCard(fields: Partial<MemberCard>) {
  const user = renderCard(vi.fn(cardFetch(makeCard(fields))));
  await screen.findByRole('heading', { name: /^Stamps/ });
  return user;
}

const text = () => document.body.textContent ?? '';

/** How many times GET /me/card was called. */
const cardCalls = (fetchFn: ReturnType<typeof vi.fn>) =>
  fetchFn.mock.calls.filter(([url]) => String(url).endsWith('/me/card')).length;

it('loads the card with the access token, showing "Loading" first', async () => {
  const fetchFn = vi.fn(cardFetch(makeCard({ stamps: 3 })));
  renderCard(fetchFn);
  expect(screen.getByText('Loading your card…')).toBeTruthy();
  expect(await screen.findByText('3 of 10 stamps')).toBeTruthy();
  expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/me/card', {
    headers: { authorization: 'Bearer access-token' },
    cache: 'no-store',
  });
  expect(screen.queryByText('Loading your card…')).toBeNull();
});

it('2a: label, count, 10 circles (3 stamped) and the next step', async () => {
  await showCard({ stamps: 3 });
  expect(
    screen.getByRole('heading', { name: 'Stamps · 1st card' }),
  ).toBeTruthy();
  const circles = document.querySelectorAll('.circle');
  expect(circles).toHaveLength(10);
  expect(document.querySelectorAll('.circle.on')).toHaveLength(3);
  expect(circles[4].textContent).toBe('5');
  expect(text()).toContain('Topping');
  expect(text()).toContain('Ramen');
  expect(screen.getByText('2 more stamps for a free topping')).toBeTruthy();
  // No banners on a plain card.
  expect(document.querySelector('.banner')).toBeNull();
  // M7.3: the QR code (from GET /me/qr) replaces the old note.
  expect(text()).not.toContain('QR code comes in the next update');
  expect(
    await screen.findByRole('img', { name: 'Member QR code' }),
  ).toBeTruthy();
  expect(screen.getByText('Show this when you order')).toBeTruthy();
});

it('asks for the QR code only after the card has loaded', async () => {
  const fetchFn = vi.fn(cardFetch(500));
  renderCard(fetchFn);
  await screen.findByText('Something went wrong');
  const urls = fetchFn.mock.calls.map(([url]) => String(url));
  expect(urls).toStrictEqual(['https://api.example.com/me/card']);
  expect(screen.queryByRole('img', { name: 'Member QR code' })).toBeNull();
});

it('draws as many circles as CONFIG says (ramenAt 12)', async () => {
  await showCard({ stamps: 7, toppingAt: 6, ramenAt: 12 });
  expect(document.querySelectorAll('.circle')).toHaveLength(12);
  expect(screen.getByText('7 of 12 stamps')).toBeTruthy();
  expect(document.querySelectorAll('.circle.reward')[0].textContent).toBe('✓'); // slot 6 stamped
});

it('2b: free topping ready', async () => {
  await showCard({ stamps: 5, topping: 'READY' });
  const banner = screen.getByText('Free topping ready').closest('.banner');
  expect(banner?.textContent).toContain('tell staff you want it');
  expect(screen.queryByText('+ Free topping')).toBeNull();
});

it('2d: free ramen ready, with the "+ Free topping" tag', async () => {
  await showCard({
    stamps: 10,
    topping: 'READY',
    ramen: 'READY',
    toppingEndsWithCard: true,
  });
  expect(screen.getByText('Free ramen ready')).toBeTruthy();
  expect(screen.getByText('+ Free topping')).toBeTruthy();
  expect(
    screen.getByText('Card full. Using the free ramen starts a new card.'),
  ).toBeTruthy();
});

it('2e: "Enjoy your free ramen!" with no time, on the 2nd card', async () => {
  await showCard({ cardNo: 2, label: '2nd card', newCardToday: true });
  const banner = screen.getByText('Enjoy your free ramen!').closest('.banner');
  expect(banner?.textContent).toContain(
    'Used today. Your new card has started.',
  );
  expect(banner?.textContent).not.toMatch(/\d{1,2}:\d{2}/); // no clock time
  expect(
    screen.getByRole('heading', { name: 'Stamps · 2nd card' }),
  ).toBeTruthy();
});

it('2f: the amber reset warning', async () => {
  await showCard({ stamps: 3, resetsOn: '2027-01-07' });
  const banner = screen
    .getByText('Your card resets on Jan 7')
    .closest('.banner');
  expect(banner?.classList.contains('amber')).toBe(true);
  expect(banner?.textContent).toContain('keep your 3 stamps');
});

it('2f and a reward banner can show together', async () => {
  await showCard({ stamps: 6, topping: 'READY', resetsOn: '2027-01-07' });
  expect(screen.getByText('Free topping ready')).toBeTruthy();
  expect(screen.getByText('Your card resets on Jan 7')).toBeTruthy();
});

it('"How rewards work" opens with the shop numbers, and closes', async () => {
  const user = await showCard({
    toppingAt: 6,
    ramenAt: 12,
    cardInactiveDays: 90,
    resetWarningDays: 14,
  });
  await user.click(screen.getByRole('button', { name: 'How rewards work' }));
  const sheet = screen.getByRole('dialog', { name: 'How rewards work' });
  expect(sheet.textContent).toContain('6 stamps: a free topping');
  expect(sheet.textContent).toContain('12 stamps: a free bowl of ramen');
  expect(sheet.textContent).toContain('No visit for 90 days?');
  expect(sheet.textContent).toContain('shows the date 14 days before');
  await user.click(within(sheet).getByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('"How rewards work" says "a month" for the default 30 days', async () => {
  const user = await showCard({});
  await user.click(screen.getByRole('button', { name: 'How rewards work' }));
  expect(screen.getByRole('dialog').textContent).toContain(
    'No visit for 180 days? Your card starts again from 0, and unused rewards end. Your card shows the date a month before.',
  );
});

it('offline: says so without calling the API, and Try again loads the card', async () => {
  setOnline(false);
  const fetchFn = vi.fn(cardFetch(makeCard({ stamps: 4 })));
  const user = renderCard(fetchFn);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('You’re offline');
  expect(alert.classList.contains('warn')).toBe(true);
  expect(fetchFn).not.toHaveBeenCalled();

  setOnline(true);
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('4 of 10 stamps')).toBeTruthy();
  // One card call (the QR panel then asks for its code: not counted here).
  expect(cardCalls(fetchFn)).toBe(1);
});

it('offline: loads by itself when the network comes back', async () => {
  setOnline(false);
  const fetchFn = vi.fn(cardFetch(makeCard({ stamps: 2 })));
  renderCard(fetchFn);
  await screen.findByRole('alert');
  setOnline(true);
  // The browser sends an 'online' event when the network comes back.
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(await screen.findByText('2 of 10 stamps')).toBeTruthy();
});

it('server error: "Something went wrong" + Try again, logging the status only', async () => {
  // The first call fails; every later one (card again, then QR) works.
  const fetchFn = vi
    .fn<typeof fetch>(cardFetch(makeCard({ stamps: 1 })))
    .mockImplementationOnce(cardFetch(500));
  const user = renderCard(fetchFn);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Something went wrong');
  expect(alert.textContent).toContain('We couldn’t load your card.');
  expect(errors).toHaveBeenCalledWith('Card error: API answered HTTP 500');
  expect(JSON.stringify(errors.mock.calls)).not.toContain('access-token');

  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('1 of 10 stamps')).toBeTruthy();
});

it('a broken answer is an error too (never wrong stamps)', async () => {
  renderCard(
    vi.fn(
      cardFetch({ ...makeCard(), stamps: 'lots' } as unknown as MemberCard),
    ),
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Something went wrong',
  );
});

it('a 401 means the sign-in ended: tells the app, shows no error', async () => {
  const onSessionEnded = vi.fn();
  renderCard(vi.fn(cardFetch(401)), { onSessionEnded });
  await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('no token any more (refresh token expired) means the sign-in ended too', async () => {
  const onSessionEnded = vi.fn();
  const fetchFn = vi.fn(cardFetch(makeCard()));
  renderCard(fetchFn, {
    onSessionEnded,
    token: async () => {
      throw new SignInError('SIGNED_OUT', 'no access token');
    },
  });
  await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
  expect(fetchFn).not.toHaveBeenCalled();
});

it('"Your card was reset" shows once, then again only after a later reset', async () => {
  const reset = makeCard({ wasReset: { stamps: 6, rewards: [] } });

  renderCard(vi.fn(cardFetch(reset)));
  expect(await screen.findByText('Your card was reset')).toBeTruthy();
  expect(text()).toContain('You hadn’t visited for 180 days');
  cleanup();

  // Opened again (same reset): not shown a second time.
  renderCard(vi.fn(cardFetch(reset)));
  await screen.findByText('0 of 10 stamps');
  expect(screen.queryByText('Your card was reset')).toBeNull();
  cleanup();

  // After the next stamp the card isn't "reset" any more…
  renderCard(vi.fn(cardFetch(makeCard({ stamps: 1 }))));
  await screen.findByText('1 of 10 stamps');
  cleanup();

  // …so a later reset shows the message again.
  renderCard(vi.fn(cardFetch(reset)));
  expect(await screen.findByText('Your card was reset')).toBeTruthy();
});

it('"Your card was reset" still shows when storage is blocked', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('SecurityError');
  });
  renderCard(
    vi.fn(cardFetch(makeCard({ wasReset: { stamps: 2, rewards: [] } }))),
  );
  expect(await screen.findByText('Your card was reset')).toBeTruthy();
});

it('the help button only shows once the card is loaded', async () => {
  setOnline(false);
  renderCard(vi.fn(cardFetch(makeCard())));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'How rewards work' })).toBeNull();
});
