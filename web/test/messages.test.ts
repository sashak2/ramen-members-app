import { describe, expect, it } from 'vitest';
import { MESSAGES, messageFor } from '../src/auth/messages';

/** An error with a name, like the ones Amplify throws. */
function named(name: string): Error {
  return Object.assign(new Error('details with a@b.ca'), { name });
}

describe('messageFor', () => {
  it.each([
    ['CodeMismatchException', MESSAGES.wrongCode],
    ['ExpiredCodeException', MESSAGES.expiredCode],
    ['NotAuthorizedException', MESSAGES.expiredCode],
    ['LimitExceededException', MESSAGES.tooManyTries],
    ['TooManyRequestsException', MESSAGES.tooManyTries],
    ['TooManyFailedAttemptsException', MESSAGES.tooManyTries],
    ['CodeDeliveryFailureException', MESSAGES.notSent],
    ['InvalidParameterException', MESSAGES.badEmail],
    ['NetworkError', MESSAGES.offline],
    ['UserLambdaValidationException', MESSAGES.general],
    ['SignInError', MESSAGES.general],
  ])('%s → "%s"', (name, expected) => {
    expect(messageFor(named(name))).toBe(expected);
  });

  it('gives the general message for something that is not an Error', () => {
    expect(messageFor('oops')).toBe(MESSAGES.general);
  });

  it('never shows the error details (they may hold the email)', () => {
    for (const message of Object.values(MESSAGES)) {
      expect(`${message.title} ${message.text}`).not.toContain('@b.ca');
    }
  });

  it('says codes work for 15 minutes (M5.2 auth session)', () => {
    expect(MESSAGES.expiredCode.text).toBe(
      'Codes work for 15 minutes. Send a new one.',
    );
  });
});
