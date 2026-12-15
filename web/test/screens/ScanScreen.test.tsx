// @vitest-environment jsdom
// Screen 4 with the camera (M9.3): a code is read, sent to POST /staff/scan,
// and the answer is screen 5 or an 8c message. Fake camera + fake fetch.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffCard } from '../../src/api';
import type { WebAppConfig } from '../../src/config';
import { ScanScreen } from '../../src/screens/ScanScreen';
import { notYourBranch } from '../../src/staff/staff-texts';
import { fakeCamera, fakeVideoElement } from './camera-fakes';

const CONFIG: WebAppConfig = {
  stage: 'dev',
  region: 'ca-central-1',
  userPoolId: 'ca-central-1_AbC123xyZ',
  userPoolClientId: 'client1',
  apiUrl: 'https://api.example.com/',
};

const CODE = 'rq1.01JF0000000000000000000001.1797276750.AbCd_EfGh-IjKlMn.sig';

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
const SCAN_ID = 'AbCd_EfGh-IjKlMn';

let logged: string[];
let onSessionEnded: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  fakeVideoElement();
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

/** A fetch that answers POST /staff/scan from a list, one answer per call. */
function scanAnswers(...answers: (() => Response | Promise<Response>)[]) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('https://api.example.com/staff/scan');
    expect(init?.method).toBe('POST');
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next();
  });
}
const ok =
  (card: StaffCard = CARD) =>
  () =>
    new Response(JSON.stringify({ ...card, scanId: SCAN_ID }), {
      status: 200,
    });
const refused = (status: number, code: string) => () =>
  new Response(JSON.stringify({ error: code }), { status });

function show(
  fetchFn: ReturnType<typeof scanAnswers>,
  extra: { problem?: ReturnType<typeof notYourBranch> } = {},
) {
  const camera = fakeCamera();
  render(
    <ScanScreen
      config={CONFIG}
      displayName="Aki"
      branchId="br2"
      branchName="Branch 2"
      problem={extra.problem ?? null}
      token={async () => 'staff-token'}
      onChangeBranch={vi.fn()}
      onSignOut={vi.fn()}
      signingOut={false}
      onSessionEnded={onSessionEnded}
      fetchFn={fetchFn as unknown as typeof fetch}
      media={camera.media}
      readVideo={camera.readVideo}
    />,
  );
  return { camera, user: userEvent.setup() };
}

const cameraOn = () =>
  screen.findByText('Point the camera at the member’s QR code');

describe('a good scan → screen 5', () => {
  it('sends the code and the tablet’s branch, then shows the member’s card', async () => {
    const fetchFn = scanAnswers(ok());
    const { camera } = show(fetchFn);
    await cameraOn();

    camera.show(CODE);
    expect(
      await screen.findByRole('heading', { name: 'Member’s card' }),
    ).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toStrictEqual({
      token: CODE,
      branchId: 'br2',
    });
    expect(init.headers).toMatchObject({ authorization: 'Bearer staff-token' });

    expect(screen.getByText('Stamps · 1st card')).toBeTruthy();
    expect(screen.getByText('4 of 10 stamps')).toBeTruthy();
    expect(screen.getByText('Last visit: Dec 8')).toBeTruthy();
    // The camera is off while the card is shown. waitFor: a camera request
    // still in progress is stopped when it arrives, a moment after the card
    // shows (a fixed check failed about 1 run in 24 on a busy machine).
    await vi.waitFor(() => expect(camera.running()).toBe(0));
  });

  it('shows ready rewards and "Already stamped today"', async () => {
    const card: StaffCard = {
      ...CARD,
      stamps: 10,
      topping: 'READY',
      ramen: 'NEXT_VISIT',
      visitedToday: true,
      lastVisitOn: '2026-12-14',
    };
    const { camera } = show(scanAnswers(ok(card)));
    await cameraOn();
    camera.show(CODE);

    // M10.4 (changed on purpose): the banner AND the disabled button say it.
    expect(
      await screen.findByRole('button', { name: 'Already stamped today' }),
    ).toHaveProperty('disabled', true);
    const ramen = screen.getByRole('region', { name: 'Free ramen unlocked' });
    expect(within(ramen).getByText('Ready from next visit')).toBeTruthy();
    expect(
      screen.getByRole('region', { name: 'Free topping ready' }),
    ).toBeTruthy();
    expect(screen.getByText('Last visit: today')).toBeTruthy();
    // No Use buttons yet (M11).
    expect(screen.queryByRole('button', { name: /Use/ })).toBeNull();
  });

  it('Scan next member: the camera again; the SAME code is ignored, a new one is sent', async () => {
    const fetchFn = scanAnswers(ok(), ok());
    const { camera, user } = show(fetchFn);
    await cameraOn();
    camera.show(CODE);
    await screen.findByRole('heading', { name: 'Member’s card' });

    await user.click(screen.getByRole('button', { name: 'Scan next member' }));
    await cameraOn();
    camera.show(CODE); // the member is still holding up the same code
    await new Promise((r) => setTimeout(r, 500));
    expect(fetchFn).toHaveBeenCalledTimes(1);

    camera.show(`${CODE}2`); // the next member's code
    await screen.findByRole('heading', { name: 'Member’s card' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('shows "Checking the code…" while waiting', async () => {
    let answer: (r: Response) => void = () => {};
    const fetchFn = scanAnswers(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    const { camera } = show(fetchFn);
    await cameraOn();
    camera.show(CODE);
    expect(await screen.findByText('Checking the code…')).toBeTruthy();
    await act(async () => answer(ok()()));
    expect(
      await screen.findByRole('heading', { name: 'Member’s card' }),
    ).toBeTruthy();
  });
});

describe('refusals (8c)', () => {
  it.each<[number, string, string]>([
    [422, 'QR_EXPIRED', 'QR code expired'],
    [409, 'QR_ALREADY_USED', 'QR code already used'],
    [422, 'NOT_A_MEMBER_CARD', 'Not a member card'],
    [403, 'NOT_YOUR_BRANCH', 'Not set up for this branch'],
  ])(
    '%i %s → "%s" + Scan again (no Try again)',
    async (status, code, title) => {
      const { camera, user } = show(scanAnswers(refused(status, code)));
      await cameraOn();
      camera.show(CODE);

      expect(await screen.findByText(title)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Scan again' }));
      expect(await cameraOn()).toBeTruthy();
    },
  );

  it('no connection (fetch fails): Try again sends the SAME code again', async () => {
    const fetchFn = scanAnswers(() => {
      throw new TypeError('Failed to fetch');
    }, ok());
    const { camera, user } = show(fetchFn);
    await cameraOn();
    camera.show(CODE);

    expect(await screen.findByText('No connection')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'Member’s card' }),
    ).toBeTruthy();
    const bodies = fetchFn.mock.calls.map(
      (c) => JSON.parse((c[1] as RequestInit).body as string).token,
    );
    expect(bodies).toStrictEqual([CODE, CODE]);
  });

  it('offline before sending: nothing is sent, Try again sends it later', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchFn = scanAnswers(ok());
    const { camera, user } = show(fetchFn);
    await cameraOn();
    camera.show(CODE);
    expect(await screen.findByText('No connection')).toBeTruthy();
    expect(fetchFn).not.toHaveBeenCalled();

    online.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'Member’s card' }),
    ).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('a 500: "Something went wrong" + Try again', async () => {
    const { camera } = show(scanAnswers(refused(500, 'SERVER_ERROR')));
    await cameraOn();
    camera.show(CODE);
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('401: the sign-in ended → onSessionEnded', async () => {
    const { camera } = show(
      scanAnswers(
        () => new Response('{"message":"Unauthorized"}', { status: 401 }),
      ),
    );
    await cameraOn();
    camera.show(CODE);
    await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
  });

  it('never logs the scanned code', async () => {
    const { camera } = show(scanAnswers(refused(500, 'SERVER_ERROR')));
    await cameraOn();
    camera.show(CODE);
    await screen.findByText('Something went wrong');
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toContain('rq1');
  });
});

describe('the tablet’s branch isn’t yours', () => {
  it('shows the message and never turns the camera on', () => {
    const { camera } = show(scanAnswers(), {
      problem: notYourBranch('Branch 2'),
    });
    expect(screen.getByText('Not set up for this branch')).toBeTruthy();
    expect(
      screen.getByText('Change this tablet’s branch to scan.'),
    ).toBeTruthy();
    expect(camera.media.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('Add stamp after a scan (M10.4)', () => {
  it('sends the scan id, the tablet’s branch and a new stamp id (a ULID)', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init?.body as string));
      expect(init?.headers).toMatchObject({
        authorization: 'Bearer staff-token',
      });
      if (url.endsWith('staff/scan')) return ok()();
      expect(url).toBe('https://api.example.com/staff/stamp');
      return new Response(
        JSON.stringify({
          card: {
            ...CARD,
            stamps: 5,
            topping: 'NEXT_VISIT',
            visitedToday: true,
          },
          unlocked: 'TOPPING',
        }),
        { status: 200 },
      );
    });
    const { camera, user } = show(
      fetchFn as unknown as ReturnType<typeof scanAnswers>,
    );
    await cameraOn();
    camera.show(CODE);
    await user.click(await screen.findByRole('button', { name: 'Add stamp' }));

    expect(await screen.findByText('Stamp added')).toBeTruthy();
    expect(bodies[1]).toStrictEqual({
      scanId: SCAN_ID,
      branchId: 'br2',
      stampId: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/),
    });
    // Never the scanned code or a member id in the stamp request.
    expect(JSON.stringify(bodies[1])).not.toContain('rq1');
  });
});
