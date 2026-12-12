// The safe logger (privacy plan): every log line from our Lambda functions goes
// through here. It writes one JSON line per call (easy to search in CloudWatch)
// and removes personal data BEFORE the line leaves the function:
//   1. a field whose NAME sounds secret (email, token, qr, …) → '[redacted]'
//   2. anything that looks like an email address, in any text → '[email]'
//   3. anything that looks like a sign-in token (a JWT) → '[token]'
//   4. anything that looks like a member's QR code (M7, "rq1.…") → '[qr]'
// Field values can only be simple values (text, numbers, true / false), so a
// whole request or Cognito event can't be logged by accident: TypeScript
// refuses to compile `log.info('x', { event })`.

/** A value allowed in a log line. Objects and arrays are left out on purpose. */
export type LogValue = string | number | boolean | null | undefined;

/** Extra details for one log line, e.g. { branchId: 'br1', stampsAfter: 5 }. */
export type LogFields = Record<string, LogValue>;

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

/** What a logger can do. `with` makes a logger that adds fields to every line. */
export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  /** `error` is `unknown`: in TypeScript a caught error can be anything. */
  error(message: string, error?: unknown, fields?: LogFields): void;
  with(fields: LogFields): Logger;
}

// Field names that must never carry their value into a log ("i" = any case).
// Not "code" on its own, so a field like errorCode stays readable.
const SECRET_NAME = /email|token|authorization|password|secret|cookie|otp|qr/i;

// Any word that contains "@" (e.g. me+member1@gmail.com). Deliberately broad:
// hiding a harmless "@" is better than letting one email through.
const EMAIL_LIKE = /[^\s"'<>]*@[^\s"'<>]*/g;

// A JWT is three base64url parts joined by dots; the first starts with "eyJ"
// (that's '{"' in base64). Cognito ID and access tokens look like this.
const JWT_LIKE = /eyJ[\w-]*\.[\w-]*\.[\w-]*/g;

// A member QR token (api/src/lib/qr-token.ts) starts with "rq1." and goes on
// with letters, digits, "-", "_" and dots. Everything from "rq1." to the end
// of that run is hidden, so a cut-off or changed token is hidden too.
// "i" = any case, in case a scanner turns the text into capitals.
const QR_LIKE = /rq1\.[\w.-]*/gi;

/** Hides email addresses, sign-in tokens and QR tokens inside a piece of text. */
export function redactText(text: string): string {
  return text
    .replace(JWT_LIKE, '[token]')
    .replace(QR_LIKE, '[qr]')
    .replace(EMAIL_LIKE, '[email]');
}

/** Returns a cleaned copy of the fields (the caller's object is not changed). */
function redactFields(fields: LogFields): LogFields {
  const clean: LogFields = {};
  for (const [name, value] of Object.entries(fields)) {
    if (SECRET_NAME.test(name)) {
      clean[name] = '[redacted]';
    } else if (typeof value === 'string') {
      clean[name] = redactText(value);
    } else {
      clean[name] = value;
    }
  }
  return clean;
}

/**
 * Turns a caught error into simple fields. Its message can contain an email
 * too (e.g. from an AWS error), but `emit` cleans every field, so not here.
 */
function errorFields(error: unknown): LogFields {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      errorStack: error.stack,
    };
  }
  // Someone threw a string or an object: keep only a text version.
  return { errorMessage: String(error) };
}

/**
 * Makes a logger. `base` fields go on every line (e.g. { fn: 'member-api' }).
 * `write` is where lines go: console.log in Lambda (CloudWatch), a fake in tests.
 */
export function createLogger(
  base: LogFields = {},
  write: (line: string) => void = (line) => console.log(line),
): Logger {
  function emit(level: LogLevel, message: string, fields: LogFields): void {
    const line = {
      level,
      message: redactText(message),
      ...redactFields(base),
      ...redactFields(fields),
    };
    // JSON.stringify leaves out fields whose value is undefined.
    write(JSON.stringify(line));
  }

  return {
    info: (message, fields = {}) => emit('INFO', message, fields),
    warn: (message, fields = {}) => emit('WARN', message, fields),
    error: (message, error, fields = {}) =>
      emit('ERROR', message, {
        ...fields,
        ...(error === undefined ? {} : errorFields(error)),
      }),
    with: (fields) => createLogger({ ...base, ...fields }, write),
  };
}
