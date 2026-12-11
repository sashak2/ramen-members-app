// A small fake of Cognito's user pool API for tests (M5.3).
// Amplify sends every call as POST https://cognito-idp.<region>.amazonaws.com/
// with a header "x-amz-target: AWSCognitoIdentityProviderService.<Action>"
// and a JSON body. This fake answers the actions sign-in uses, the way the
// real service does for our user pool (email codes, no passwords, prevent
// user existence errors). It's a model of Cognito, not Cognito: the real
// check is the sign-in test on dev.
import { vi } from 'vitest';

export const SIGN_UP_CODE = '123456'; // 6 digits, like real sign-up codes
export const SIGN_IN_CODE = '12345678'; // 8 digits, like real sign-in codes
export const USER_ID = '01KC0000000000000000000000';

interface User {
  sub: string;
  email: string;
  confirmed: boolean;
}

/** One recorded call: the action name and the request body. */
export interface Call {
  action: string;
  body: Record<string, unknown>;
}

export class FakeCognito {
  readonly calls: Call[] = [];
  private readonly users = new Map<string, User>();
  private nextId = 1;
  /** Emails SES can't send to (e.g. not verified in the SES sandbox). */
  readonly undeliverable = new Set<string>();
  /** Make the next sign-in session look expired (more than 15 minutes). */
  expireSessions = false;
  /** Answer every request with a network failure (phone offline). */
  offline = false;

  addUser(email: string, confirmed = true): void {
    this.users.set(email, { sub: `sub-${this.nextId++}`, email, confirmed });
  }

  isConfirmed(email: string): boolean | undefined {
    return this.users.get(email)?.confirmed;
  }

  /** Just the action names, in order. */
  actions(): string[] {
    return this.calls.map((call) => call.action);
  }

  /** Replaces the global fetch with this fake. Undo with vi.unstubAllGlobals(). */
  install(): void {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      this.handle(input, init),
    );
  }

  private async handle(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    if (this.offline) {
      throw new TypeError('Failed to fetch');
    }
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://cognito-idp.ca-central-1.amazonaws.com')) {
      throw new Error(`fake Cognito got an unexpected URL: ${url}`);
    }
    const headers = new Headers(init?.headers);
    const target = headers.get('x-amz-target') ?? '';
    const action = target.replace('AWSCognitoIdentityProviderService.', '');
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<
      string,
      unknown
    >;
    this.calls.push({ action, body });
    try {
      return json(200, this.answer(action, body));
    } catch (error) {
      if (error instanceof CognitoError) {
        return json(400, { __type: error.type, message: error.message });
      }
      throw error;
    }
  }

  private answer(action: string, body: Record<string, unknown>): object {
    switch (action) {
      case 'SignUp':
        return this.signUp(body);
      case 'ConfirmSignUp':
        return this.confirmSignUp(body);
      case 'ResendConfirmationCode':
        return this.resend(body);
      case 'InitiateAuth':
        return this.initiateAuth(body);
      case 'RespondToAuthChallenge':
        return this.respond(body);
      case 'RevokeToken':
        return {};
      default:
        throw new Error(`fake Cognito doesn't know ${action}`);
    }
  }

  private signUp(body: Record<string, unknown>): object {
    const email = String(body.Username);
    if (this.users.has(email)) {
      throw new CognitoError('UsernameExistsException', 'User already exists');
    }
    if (body.Password !== undefined) {
      throw new Error('members must sign up without a password');
    }
    this.deliver(email);
    this.addUser(email, false);
    return {
      UserConfirmed: false,
      UserSub: this.users.get(email)!.sub,
      CodeDeliveryDetails: delivery(email),
      Session: 'sign-up-session',
    };
  }

  private confirmSignUp(body: Record<string, unknown>): object {
    const user = this.users.get(String(body.Username));
    if (!user) {
      throw new CognitoError(
        'UserNotFoundException',
        'Username/client id combination not found.',
      );
    }
    if (body.ConfirmationCode !== SIGN_UP_CODE) {
      throw new CognitoError(
        'CodeMismatchException',
        'Invalid verification code provided, please try again.',
      );
    }
    user.confirmed = true;
    return { Session: 'confirmed-session' };
  }

  private resend(body: Record<string, unknown>): object {
    const email = String(body.Username);
    this.deliver(email);
    return { CodeDeliveryDetails: delivery(email) };
  }

  private initiateAuth(body: Record<string, unknown>): object {
    if (body.AuthFlow !== 'USER_AUTH') {
      throw new Error(`unexpected AuthFlow ${String(body.AuthFlow)}`);
    }
    const params = body.AuthParameters as Record<string, string>;
    const user = this.users.get(params.USERNAME);
    // Auto sign-in after a confirmed sign-up: the session is the "ticket".
    if (body.Session === 'confirmed-session' && user?.confirmed) {
      return { AuthenticationResult: tokens(user) };
    }
    if (user && !user.confirmed) {
      throw new CognitoError(
        'UserNotConfirmedException',
        'User is not confirmed.',
      );
    }
    if (params.PREFERRED_CHALLENGE !== 'EMAIL_OTP') {
      throw new Error('members must ask for an email code');
    }
    // Unknown email: Cognito pretends a code was sent (prevent user existence errors).
    if (user) {
      this.deliver(user.email);
    }
    return {
      ChallengeName: 'EMAIL_OTP',
      Session: this.expireSessions ? 'old-session' : 'otp-session',
      ChallengeParameters: {
        CODE_DELIVERY_DELIVERY_MEDIUM: 'EMAIL',
        CODE_DELIVERY_DESTINATION: 'm***@e***',
      },
    };
  }

  private respond(body: Record<string, unknown>): object {
    const answers = body.ChallengeResponses as Record<string, string>;
    const user = this.users.get(answers.USERNAME);
    if (body.Session === 'old-session') {
      throw new CognitoError(
        'NotAuthorizedException',
        'Invalid session for the user, session is expired.',
      );
    }
    if (!user || answers.EMAIL_OTP_CODE !== SIGN_IN_CODE) {
      throw new CognitoError(
        'CodeMismatchException',
        'Invalid code or auth state for the user.',
      );
    }
    return { AuthenticationResult: tokens(user) };
  }

  private deliver(email: string): void {
    if (this.undeliverable.has(email)) {
      throw new CognitoError(
        'CodeDeliveryFailureException',
        'Unable to deliver message',
      );
    }
  }
}

class CognitoError extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

function json(status: number, body: object): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/x-amz-json-1.1' },
  });
}

function delivery(email: string): object {
  return {
    AttributeName: 'email',
    DeliveryMedium: 'EMAIL',
    Destination: `${email[0]}***@e***`,
  };
}

/** Fake but well-formed tokens (Amplify reads them, nobody checks a signature here). */
function tokens(user: User): object {
  const now = Math.floor(Date.now() / 1000);
  const access = jwt({
    sub: user.sub,
    username: user.sub,
    token_use: 'access',
    client_id: 'testclient',
    scope: 'aws.cognito.signin.user.admin',
    userId: USER_ID,
    origin_jti: 'jti-1',
    iat: now,
    exp: now + 3600,
  });
  const id = jwt({
    sub: user.sub,
    email: user.email,
    'cognito:username': user.sub,
    token_use: 'id',
    aud: 'testclient',
    iat: now,
    exp: now + 3600,
  });
  return {
    AccessToken: access,
    IdToken: id,
    RefreshToken: 'fake-refresh-token',
    ExpiresIn: 3600,
    TokenType: 'Bearer',
  };
}

function jwt(payload: object): string {
  // base64url = base64 with - and _ instead of + and /, and no "=" at the end.
  const part = (value: object) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part(payload)}.signature`;
}
