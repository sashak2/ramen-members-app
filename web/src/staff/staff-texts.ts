// The texts of staff mode (M8.3), from the App screens design (8a, 8b, 8c).
// Kept in one place so tests and screens use the same words.
import type { Message } from '../auth/messages';

export const STAFF_MESSAGES = {
  // 8c "Not a staff account" + what to do if the manager just added you
  // (a group change only shows in a NEW token, M4 lesson 6).
  notStaff: {
    title: 'Not a staff account',
    text: 'Only accounts the manager added to the staff group can add stamps. If the manager just added you, sign out and sign in again.',
  },
  // In the staff group, but add-staff wrote no profile (403 NO_STAFF_PROFILE).
  noProfile: {
    title: 'Not set up yet',
    text: 'Your staff account has no branches yet. Ask the manager to add you.',
  },
  // A profile whose branches are all closed (GET /staff/me: branches []).
  noBranches: {
    title: 'No open branches',
    text: 'None of the branches in your staff profile is open. Ask the manager to check your branches.',
  },
  offline: {
    title: 'You’re offline',
    text: 'Staff mode needs the internet. Connect, then tap Try again.',
  },
  failed: {
    title: 'Something went wrong',
    text: 'We couldn’t load your staff profile. Try again in a minute.',
  },
  // Shown on the staff sign-in screen when the 30-day sign-in ended.
  signedOut: {
    title: 'Please sign in again',
    text: 'Your staff sign-in has ended. Sign in with your staff email.',
  },
} satisfies Record<string, Message>;

/**
 * 8c "Not set up for this branch", built as ONE string (design lesson from
 * M2: text around a value must not lose its spaces).
 */
export function notYourBranch(branchName: string): Message {
  return {
    title: 'Not set up for this branch',
    text: `Your profile doesn’t include ${branchName}. Ask the manager to add it, or change this tablet’s branch.`,
  };
}

/** 8b button: "Use Branch 1 on this tablet" (one string, same reason). */
export function useBranchLabel(branchName: string): string {
  return `Use ${branchName} on this tablet`;
}

/** The scan screen's chip: "Aki · Branch 1". */
export function chipLabel(displayName: string, branchName: string): string {
  return `${displayName} · ${branchName}`;
}
