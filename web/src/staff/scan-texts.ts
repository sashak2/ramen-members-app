// The texts of the scan (M9.3), from the App screens design: screen 4 (scan),
// screen 5 (the member's card for staff) and the 8c messages. Pure
// functions, table-tested, so the screens only place them.
import { ApiError, type StaffCard } from '../api';
import type { Message } from '../auth/messages';
import { shortDate } from '../card-texts';
import type { CameraProblem } from './qr-reader';
import { notYourBranch, STAFF_MESSAGES } from './staff-texts';

/** 8c: yellow edge = "try again", red edge = "ask someone / change something". */
export type Tone = 'warn' | 'error';

export interface ToneMessage {
  message: Message;
  tone: Tone;
}

export const SCAN_MESSAGES = {
  expired: {
    title: 'QR code expired',
    text: 'Codes change every 30 seconds. Ask the member to show their card again.',
  },
  used: {
    title: 'QR code already used',
    text: 'This code was scanned before. Ask for the new code on their screen.',
  },
  notMemberCard: {
    title: 'Not a member card',
    text: 'Scan the QR code on the member’s Card tab.',
  },
  // The scan didn't reach the server: nothing was saved, the code is unused.
  offline: {
    title: 'No connection',
    text: 'Nothing changed. Connect, then tap Try again.',
  },
  failed: {
    title: 'Something went wrong',
    text: 'The code wasn’t checked. Tap Try again, or scan the member’s next code.',
  },
} satisfies Record<string, Message>;

/** Screen 8c camera messages, by CameraProblem (every one must have a text). */
export const CAMERA_MESSAGES: Record<CameraProblem, Message> = {
  denied: {
    title: 'Camera is off',
    text: 'Allow camera access for this site in the browser settings, then tap Try again.',
  },
  noCamera: {
    title: 'No camera found',
    text: 'This device has no camera the app can use.',
  },
  busy: {
    title: 'Camera is busy',
    text: 'Another app is using the camera. Close it, then tap Try again.',
  },
  unavailable: {
    title: 'Camera not available',
    text: 'This browser can’t use the camera here. Open the app at its https:// address in Chrome or Safari.',
  },
  failed: {
    title: 'Camera didn’t start',
    text: 'Tap Try again. If it keeps happening, restart the browser.',
  },
};

/**
 * What the tablet shows when a scan failed. `branchName` goes into "Not set
 * up for this branch". Errors that aren't our API's become "Something went
 * wrong"; a failed network call ("Failed to fetch" is a TypeError) becomes
 * "No connection".
 */
export function scanErrorMessage(
  error: unknown,
  branchName: string,
): ToneMessage {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'QR_EXPIRED':
        return { message: SCAN_MESSAGES.expired, tone: 'warn' };
      case 'QR_ALREADY_USED':
        return { message: SCAN_MESSAGES.used, tone: 'warn' };
      case 'NOT_A_MEMBER_CARD':
        return { message: SCAN_MESSAGES.notMemberCard, tone: 'warn' };
      case 'NOT_YOUR_BRANCH':
        return { message: notYourBranch(branchName), tone: 'error' };
      case 'NO_STAFF_PROFILE':
        return { message: STAFF_MESSAGES.noProfile, tone: 'error' };
    }
    return { message: SCAN_MESSAGES.failed, tone: 'error' };
  }
  if (error instanceof TypeError) {
    return { message: SCAN_MESSAGES.offline, tone: 'warn' };
  }
  return { message: SCAN_MESSAGES.failed, tone: 'error' };
}

/** Only these refusals can be fixed by sending the SAME code again. */
export function canRetrySameCode(error: unknown): boolean {
  // The request never got an answer (offline), or the server failed before
  // checking: the code may still be unused. A refusal (expired, used, not
  // ours, wrong branch) would only be refused again.
  if (error instanceof TypeError) return true;
  return error instanceof ApiError && error.status >= 500;
}

// ----- Screen 5: the member's card for staff -----

/**
 * The yellow banner at the top of screen 5 (5b), or null. Since M10.4 it
 * says when and by whom: "This card got a stamp at 12:41 (by Ken)."
 */
export function visitBanner(card: StaffCard): Message | null {
  if (card.freeRamenToday) {
    return {
      title: 'Free ramen used today',
      text: 'A new card started today. No stamp this visit.',
    };
  }
  if (card.visitedToday) {
    const { visit } = card;
    let when = 'today';
    if (visit) {
      const who = visit.byYou ? 'you' : visit.staffName;
      when = who ? `at ${visit.time} (by ${who})` : `at ${visit.time}`;
    }
    return {
      title: 'Already stamped today',
      text: `This card got a stamp ${when}. One stamp per visit.`,
    };
  }
  return null;
}

/**
 * The Add stamp button on screen 5 (design 5 / 5b): its label, and whether
 * it can be tapped. The server checks the same rules again.
 */
export function addStampButton(card: StaffCard): {
  label: string;
  disabled: boolean;
} {
  if (card.freeRamenToday) {
    return { label: 'Free ramen visit: no stamp', disabled: true };
  }
  if (card.visitedToday) {
    return { label: 'Already stamped today', disabled: true };
  }
  if (card.stamps >= card.ramenAt) {
    return { label: 'Card is full', disabled: true };
  }
  return { label: 'Add stamp', disabled: false };
}

/** The 8c messages of Add stamp (M10.4). */
export const STAMP_MESSAGES = {
  // The scan is older than 15 minutes (or was never made on this tablet).
  scanExpired: {
    title: 'Scan again',
    text: 'This scan is more than 15 minutes old. Scan the member’s code again.',
  },
  // Another tablet stamped this card a moment ago.
  alreadyStamped: {
    title: 'Already stamped today',
    text: 'This card got a stamp today. One stamp per visit.',
  },
  cardFull: {
    title: 'Card is full',
    text: 'The free ramen comes next. No stamp this visit.',
  },
  // Design 8c "No connection": safe, because Try again sends the same stamp id.
  offline: {
    title: 'No connection',
    text: 'Nothing changed yet. Tap Try again: it can’t add a second stamp.',
  },
  failed: {
    title: 'Something went wrong',
    text: 'The stamp may not be saved. Tap Try again: it can’t add a second stamp.',
  },
} satisfies Record<string, Message>;

/** What the tablet shows when Add stamp failed. */
export function stampErrorMessage(
  error: unknown,
  branchName: string,
): ToneMessage {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'SCAN_EXPIRED':
        return { message: STAMP_MESSAGES.scanExpired, tone: 'warn' };
      case 'ALREADY_VISITED_TODAY':
        return { message: STAMP_MESSAGES.alreadyStamped, tone: 'warn' };
      case 'CARD_FULL':
        return { message: STAMP_MESSAGES.cardFull, tone: 'warn' };
      case 'NOT_YOUR_BRANCH':
        return { message: notYourBranch(branchName), tone: 'error' };
      case 'NO_STAFF_PROFILE':
        return { message: STAFF_MESSAGES.noProfile, tone: 'error' };
    }
    return { message: STAMP_MESSAGES.failed, tone: 'error' };
  }
  if (error instanceof TypeError) {
    return { message: STAMP_MESSAGES.offline, tone: 'warn' };
  }
  return { message: STAMP_MESSAGES.failed, tone: 'error' };
}

/** A note when the card was reset after the long break (screen 5). */
export function resetNote(card: StaffCard): Message | null {
  return card.wasReset
    ? {
        title: 'Card was reset',
        text: 'No visit for a long time, so this card started again at 0.',
      }
    : null;
}

/** "Last visit: Dec 8", "Last visit: today" or "No visits yet". */
export function lastVisitText(card: StaffCard): string {
  if (card.lastVisitOn === null) return 'No visits yet';
  if (card.lastVisitOn === card.today) return 'Last visit: today';
  return `Last visit: ${shortDate(card.lastVisitOn)}`;
}

/** "4 of 10 stamps", for screen readers (the screen shows "4 / 10"). */
export function stampsLabel(card: StaffCard): string {
  return `${card.stamps} of ${card.ramenAt} stamps`;
}

/** One reward box on screen 5 (red edge). */
export interface RewardBox {
  kind: 'RAMEN' | 'TOPPING';
  title: string;
  text: string;
  /** Unlocked with today's stamp: "Ready from next visit", no Use button. */
  nextVisit: boolean;
}

/**
 * The reward boxes, free ramen first (design 5). Only rewards that are
 * ready, or unlocked today; NOT_UNLOCKED and USED show nothing.
 */
export function rewardBoxes(card: StaffCard): RewardBox[] {
  const boxes: RewardBox[] = [];
  if (card.ramen === 'READY') {
    boxes.push({
      kind: 'RAMEN',
      title: 'Free ramen ready',
      text: 'Give one free bowl in this order. No stamp today, and a new card starts.',
      nextVisit: false,
    });
  } else if (card.ramen === 'NEXT_VISIT') {
    boxes.push({
      kind: 'RAMEN',
      title: 'Free ramen unlocked',
      text: 'Unlocked with today’s stamp. Tell the member it’s ready from their next visit.',
      nextVisit: true,
    });
  }

  if (card.topping === 'READY') {
    let text = 'Ask if they want it in this order. It doesn’t use up stamps.';
    if (card.ramen === 'READY') {
      text =
        'Still unused: add it to the free ramen. It ends when the new card starts.';
    } else if (card.ramen === 'NEXT_VISIT') {
      text =
        'Ask if they want it in this order. If not, it can go on the free ramen next visit.';
    }
    boxes.push({
      kind: 'TOPPING',
      title: 'Free topping ready',
      text,
      nextVisit: false,
    });
  } else if (card.topping === 'NEXT_VISIT') {
    boxes.push({
      kind: 'TOPPING',
      title: 'Free topping unlocked',
      text: 'Unlocked with today’s stamp. Tell the member it’s ready from their next visit.',
      nextVisit: true,
    });
  }
  return boxes;
}
