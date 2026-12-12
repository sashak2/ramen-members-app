// What the member reads when something goes wrong during sign-in (M5.3).
// Texts from the design (screen 7 "Messages members see"), plus three new
// ones for sign-in: offline, email not sent, and a bad email address.
import { errorName } from './sign-in';

export interface Message {
  title: string;
  text: string;
}

export const MESSAGES = {
  wrongCode: {
    title: 'That code didn’t work',
    text: 'Check the latest email from us, or send a new code.',
  },
  expiredCode: {
    title: 'That code has expired',
    text: 'Codes work for 15 minutes. Send a new one.',
  },
  tooManyTries: {
    title: 'Too many tries',
    text: 'Wait a few minutes, then send a new code.',
  },
  notSent: {
    title: 'We couldn’t send the email',
    text: 'Check the address and try again. This demo can only send codes to test emails.',
  },
  badEmail: {
    title: 'Check your email address',
    text: 'It should look like name@example.com.',
  },
  offline: {
    title: 'You’re offline',
    text: 'Connect to the internet, then try again.',
  },
  // Screen 7. Shown on the log in screen when the sign-in ended by itself:
  // the refresh token lasts 30 days (Cognito app client setting).
  signedOut: {
    title: 'Please log in again',
    text: 'You were signed out after 30 days. Your stamps are safe.',
  },
  general: {
    title: 'Something went wrong',
    text: 'Please try again in a minute.',
  },
} satisfies Record<string, Message>;
// "satisfies": TypeScript checks that every entry is a Message, but keeps the
// exact key names, so MESSAGES.wrongCode works and MESSAGES.typo is an error.

/**
 * The message for an error from Amplify / Cognito (by its name).
 * The error details stay out of the screen: they may hold the email.
 */
export function messageFor(error: unknown): Message {
  switch (errorName(error)) {
    case 'CodeMismatchException':
      return MESSAGES.wrongCode;
    // ExpiredCodeException: an old sign-up code. NotAuthorizedException: the
    // sign-in session ran out (15 minutes) or too many wrong codes were tried.
    case 'ExpiredCodeException':
    case 'NotAuthorizedException':
      return MESSAGES.expiredCode;
    case 'LimitExceededException':
    case 'TooManyRequestsException':
    case 'TooManyFailedAttemptsException':
      return MESSAGES.tooManyTries;
    case 'CodeDeliveryFailureException':
      return MESSAGES.notSent;
    case 'InvalidParameterException':
      return MESSAGES.badEmail;
    case 'NetworkError': // Amplify's name when fetch itself failed
      return MESSAGES.offline;
    default:
      return MESSAGES.general;
  }
}
