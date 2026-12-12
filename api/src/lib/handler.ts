// The shared start of every API function: check the caller, find the route,
// run it, and turn any crash into a plain 500 answer (logged without personal data).
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { readCaller, type Caller, type Claims } from './caller';
import { apiError } from './http';
import { createLogger, type Logger } from './log';

/** What a route gets: the caller, the request and a logger for this request. */
export interface RouteContext {
  caller: Caller;
  event: APIGatewayProxyEventV2WithJWTAuthorizer;
  log: Logger;
}

/** One route's code. It returns a Promise because routes will read DynamoDB. */
export type Route = (
  context: RouteContext,
) => Promise<APIGatewayProxyStructuredResultV2>;

export interface ApiOptions {
  /** Name in every log line, e.g. 'member-api'. */
  fn: string;
  /** If set, only callers in this Cognito group get in (else 403). */
  requireGroup?: string;
  /** Routes by API Gateway's route key, e.g. 'GET /me/card'. */
  routes: Record<string, Route>;
  /** Where log lines go (tests pass a fake). */
  write?: (line: string) => void;
}

/** Builds a Lambda handler from the options. */
export function createApiHandler(options: ApiOptions) {
  const baseLog = createLogger({ fn: options.fn }, options.write);

  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    // API Gateway's request id: also shown to the user on an error screen
    // later, so a problem can be found in CloudWatch.
    const log = baseLog.with({
      requestId: event.requestContext.requestId,
      route: event.routeKey,
    });

    // `?.` stops at a missing part instead of crashing (no authorizer = no claims).
    const caller = readCaller(
      event.requestContext.authorizer?.jwt?.claims as Claims | undefined,
    );
    if (!caller) {
      log.warn('rejected: no valid access token');
      return apiError(401, 'UNAUTHORIZED');
    }

    // Checked here AND in API Gateway (scope ramen/staff): if one check is ever
    // misconfigured, the other still stops a member from using staff routes.
    if (options.requireGroup && !caller.groups.includes(options.requireGroup)) {
      log.warn('rejected: not in group', { group: options.requireGroup });
      return apiError(403, 'FORBIDDEN');
    }

    const route = options.routes[event.routeKey];
    if (!route) {
      log.warn('no such route');
      return apiError(404, 'NOT_FOUND');
    }

    try {
      return await route({ caller, event, log });
    } catch (error) {
      // The details go to CloudWatch (cleaned); the caller only gets the code.
      log.error('route failed', error);
      return apiError(500, 'SERVER_ERROR');
    }
  };
}
