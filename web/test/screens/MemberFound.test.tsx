// @vitest-environment jsdom
// Screen 5 with Add stamp (M10.4): the button's states, "Stamp added", the
// 8c messages, and Try again sending the SAME stamp id.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type StaffCard, type StampAnswer } from '../../src/api';
import { MemberFound } from '../../src/screens/MemberFound';

const CARD: StaffCard = {
  today: '2026-12-14',
  label: '1st card',
  stamps: 4,
  toppingAt: 5,
  ramenAt: 10,
  topping: 'NOT_UNLOCKED',
  ramen: 'NOT_UNLOCKED',
  toppingEndsWithCard: false,
  visitedToday: false,
  freeRamenToday: false,
  lastVisitOn: '2026-12-08',
  wasReset: false,
  visit: null,
};

// The answer to the 5th stamp: the topping is unlocked today.
const FIFTH: StampAnswer = {
  card: {
    ...CARD,
    stamps: 5,
    topping: 'NEXT_VISIT',
    visitedToday: true,
    lastVisitOn: '2026-12-14',
  },
  unlocked: 'TOPPING',
};

let logged: string[];
let onSessionEnded: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
  onSessionEnded = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(
  addStamp: (stampId: string) => Promise<StampAnswer>,
  card: StaffCard = CARD,
) {
  let ids = 0;
  const onScanNext = vi.fn();
  render(
    <MemberFound
      card={card}
      branchName="Branch 2"
      addStamp={addStamp}
      onSessionEnded={onSessionEnded}
      onScanNext={onScanNext}
      newId={() => `STAMP-${(ids += 1)}`}
    />,
  );
  return { onScanNext };
}

const addButton = () => screen.getByRole('button', { name: 'Add stamp' });

describe('Add stamp: the happy path', () => {
  it('adds the stamp: "Stamp added", the new count and the unlocked topping', async () => {
    const addStamp = vi.fn(async () => FIFTH);
    show(addStamp);
    await userEvent.click(addButton());

    expect(await screen.findByText('Stamp added')).toBeTruthy();
    expect(screen.getByText('5 of 10 stamps')).toBeTruthy();
    const topping = screen.getByRole('region', {
      name: 'Free topping unlocked',
    });
    expect(topping.textContent).toContain('Ready from next visit');
    // The button is gone (no 2nd stamp from this screen), and no 5b banner
    // about "already stamped": staff just did it themselves.
    expect(screen.queryByRole('button', { name: /stamp/i })).toBeNull();
    expect(screen.queryByText('Already stamped today')).toBeNull();
    expect(addStamp).toHaveBeenCalledTimes(1);
    expect(addStamp).toHaveBeenCalledWith('STAMP-1');
  });

  it('shows "Adding stamp…" and can’t be tapped twice while waiting', async () => {
    let finish: (answer: StampAnswer) => void = () => {};
    const addStamp = vi.fn(
      () =>
        new Promise<StampAnswer>((resolve) => {
          finish = resolve;
        }),
    );
    show(addStamp);
    await userEvent.click(addButton());
    const busy = screen.getByRole('button', { name: 'Adding stamp…' });
    expect(busy).toHaveProperty('disabled', true);
    await userEvent.click(busy);
    expect(addStamp).toHaveBeenCalledTimes(1);
    finish(FIFTH);
    expect(await screen.findByText('Stamp added')).toBeTruthy();
  });
});

describe('Add stamp: the button follows the card (5 / 5b)', () => {
  it('already stamped today: a disabled button + the 5b banner with time and name', () => {
    show(vi.fn(), {
      ...CARD,
      visitedToday: true,
      lastVisitOn: '2026-12-14',
      visit: { time: '12:41', staffName: 'Ken', byYou: false },
    });
    expect(
      screen.getByRole('button', { name: 'Already stamped today' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByText(
        'This card got a stamp at 12:41 (by Ken). One stamp per visit.',
      ),
    ).toBeTruthy();
  });

  it('a full card: "Card is full", disabled', () => {
    show(vi.fn(), { ...CARD, stamps: 10, ramen: 'READY' });
    expect(screen.getByRole('button', { name: 'Card is full' })).toHaveProperty(
      'disabled',
      true,
    );
  });
});

describe('Add stamp: refusals (8c)', () => {
  it('an old scan: "Scan again", no Try again', async () => {
    show(vi.fn(async () => Promise.reject(new ApiError(422, 'SCAN_EXPIRED'))));
    await userEvent.click(addButton());
    expect(await screen.findByText('Scan again')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // Scan next member is still there.
    expect(
      screen.getByRole('button', { name: 'Scan next member' }),
    ).toBeTruthy();
  });

  it('another tablet was faster: "Already stamped today"', async () => {
    show(
      vi.fn(async () =>
        Promise.reject(new ApiError(409, 'ALREADY_VISITED_TODAY')),
      ),
    );
    await userEvent.click(addButton());
    expect(
      await screen.findByText(
        'This card got a stamp today. One stamp per visit.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('no connection: Try again sends the SAME stamp id', async () => {
    const addStamp = vi
      .fn<(stampId: string) => Promise<StampAnswer>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(FIFTH);
    show(addStamp);
    await userEvent.click(addButton());
    expect(await screen.findByText('No connection')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Stamp added')).toBeTruthy();
    expect(addStamp.mock.calls).toStrictEqual([['STAMP-1'], ['STAMP-1']]);
  });

  it('a server error: Try again, same id; only the error NAME is logged', async () => {
    const addStamp = vi
      .fn<(stampId: string) => Promise<StampAnswer>>()
      .mockRejectedValueOnce(new ApiError(500, 'SERVER_ERROR'))
      .mockResolvedValueOnce(FIFTH);
    show(addStamp);
    await userEvent.click(addButton());
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Stamp added')).toBeTruthy();
    expect(addStamp.mock.calls).toStrictEqual([['STAMP-1'], ['STAMP-1']]);
    expect(logged).toStrictEqual(['Stamp error: ApiError']);
  });

  it('offline before sending: nothing is sent; Try again sends it later', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const addStamp = vi.fn(async () => FIFTH);
    show(addStamp);
    await userEvent.click(addButton());
    expect(await screen.findByText('No connection')).toBeTruthy();
    expect(addStamp).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Stamp added')).toBeTruthy();
    expect(addStamp).toHaveBeenCalledWith('STAMP-1');
  });

  it('the sign-in ended (401): back to sign-in', async () => {
    show(vi.fn(async () => Promise.reject(new ApiError(401))));
    await userEvent.click(addButton());
    await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
  });
});

describe('Scan next member', () => {
  it('goes back to the camera', async () => {
    const { onScanNext } = show(vi.fn());
    await userEvent.click(
      screen.getByRole('button', { name: 'Scan next member' }),
    );
    expect(onScanNext).toHaveBeenCalledTimes(1);
  });
});
