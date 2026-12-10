import { describe, expect, it } from 'vitest';
import { createLogger, redactText, type LogFields } from '../../src/lib/log';

// A logger that collects its lines in an array instead of printing them.
function captureLogger(base: LogFields = {}) {
  const lines: string[] = [];
  const log = createLogger(base, (line) => lines.push(line));
  return { log, lines };
}

// A real-looking (but fake) JWT: three base64url parts, the first starts with "eyJ".
const FAKE_JWT =
  'eyJraWQiOiJ0ZXN0IiwiYWxnIjoiUlMyNTYifQ.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJl';

describe('redactText', () => {
  it.each([
    ['plain email', 'a@example.com', '[email]'],
    ['plus address', 'me+member1@gmail.com', '[email]'],
    ['upper case', 'ME@EXAMPLE.COM', '[email]'],
    ['inside a sentence', 'User a@b.ca not found', 'User [email] not found'],
    ['in quotes', 'email "a@b.ca" is bad', 'email "[email]" is bad'],
    ['JWT', `Bearer ${FAKE_JWT}`, 'Bearer [token]'],
    ['nothing secret', 'stamp added at br1', 'stamp added at br1'],
  ])('%s', (_name, input, expected) => {
    expect(redactText(input)).toBe(expected);
  });
});

describe('createLogger', () => {
  it('writes one JSON line with level, message and fields', () => {
    const { log, lines } = captureLogger({ fn: 'member-api' });
    log.info('card read', { branchId: 'br1', stamps: 4, ready: true });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toStrictEqual({
      level: 'INFO',
      message: 'card read',
      fn: 'member-api',
      branchId: 'br1',
      stamps: 4,
      ready: true,
    });
  });

  it.each([
    'email',
    'userEmail',
    'accessToken',
    'idToken',
    'authorization',
    'qrPayload',
    'otp',
  ])('hides the value of a field named %s', (name) => {
    const { log, lines } = captureLogger();
    log.info('x', { [name]: 'something-private' });
    expect(JSON.parse(lines[0])[name]).toBe('[redacted]');
  });

  it('keeps fields like errorCode readable', () => {
    const { log, lines } = captureLogger();
    log.warn('blocked', { errorCode: 'ALREADY_VISITED_TODAY' });
    expect(JSON.parse(lines[0]).errorCode).toBe('ALREADY_VISITED_TODAY');
  });

  it('logs an error with its name and a cleaned message', () => {
    const { log, lines } = captureLogger();
    log.error('save failed', new TypeError('no user a@b.ca'), { step: 2 });

    const line = JSON.parse(lines[0]);
    expect(line).toMatchObject({
      level: 'ERROR',
      message: 'save failed',
      step: 2,
      errorName: 'TypeError',
      errorMessage: 'no user [email]',
    });
    expect(line.errorStack).toContain('TypeError');
  });

  it('copes with a thrown value that is not an Error', () => {
    const { log, lines } = captureLogger();
    log.error('odd', 'just text from x@y.z');
    expect(JSON.parse(lines[0]).errorMessage).toBe('just text from [email]');
  });

  it('adds fields to every line with `with`, without changing the original', () => {
    const { log, lines } = captureLogger({ fn: 'staff-api' });
    const requestLog = log.with({ requestId: 'req-1' });
    requestLog.info('one');
    log.info('two');

    expect(JSON.parse(lines[0])).toMatchObject({
      fn: 'staff-api',
      requestId: 'req-1',
    });
    expect(JSON.parse(lines[1]).requestId).toBeUndefined();
  });

  it('does not change the fields object it was given', () => {
    const { log } = captureLogger();
    const fields = { email: 'a@b.ca' };
    log.info('x', fields);
    expect(fields).toStrictEqual({ email: 'a@b.ca' });
  });
});

// The privacy plan's promise: "a unit test fails if an email reaches a log line".
// Every way an email could sneak in, through every method. No line may
// contain an "@" or the token text at all.
describe('no email or token ever reaches a log line', () => {
  const email = 'Sneaky.Person+test@Example.co.uk';
  const { log, lines } = captureLogger({ base: email });
  const child = log.with({ note: `from ${email}` });

  log.info(`message ${email}`, { anything: email, email });
  log.warn('w', { list: `${email}, other@example.com` });
  log.error(`e ${email}`, new Error(`failed for ${email}`), { x: email });
  log.error('e2', { toString: () => email });
  log.error('e3', FAKE_JWT, { header: `Bearer ${FAKE_JWT}` });
  child.info('child', { token: FAKE_JWT });

  it('wrote every line', () => {
    expect(lines).toHaveLength(6);
  });

  it.each(lines.map((line, index) => [index + 1, line]))(
    'line %i has no "@" and no token',
    (_index, line) => {
      expect(line).not.toContain('@');
      expect(line).not.toContain(FAKE_JWT);
      expect(line).not.toMatch(/eyJ/);
    },
  );
});
