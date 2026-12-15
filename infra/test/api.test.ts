import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAFF_SCOPE } from '../../api/src/lib/scopes';
import { LOCAL_DEV_ORIGIN } from '../lib/api';
import { STAGES, Stage } from '../lib/config';
import { RamenAppStack } from '../lib/ramen-app-stack';
import { PROTECTED_ROUTES } from '../scripts/protected-routes';

function templateFor(stage: Stage): Template {
  const app = new App();
  const stack = new RamenAppStack(app, `Test-${stage}`, {
    stage,
    senderEmail: 'test@example.com',
    env: { account: '111111111111', region: 'ca-central-1' },
  });
  return Template.fromStack(stack);
}

// The CloudFormation "Ref" or "Fn::GetAtt" text points at another resource
// by its logical id. These helpers turn a route into the function it calls.
type Resources = Record<string, { Properties: Record<string, unknown> }>;

function functionIdForRoute(template: Template, routeKey: string): string {
  const routes = template.findResources('AWS::ApiGatewayV2::Route', {
    Properties: { RouteKey: routeKey },
  }) as Resources;
  const [route] = Object.values(routes);
  // Target looks like { "Fn::Join": ["", ["integrations/", { Ref: "<id>" }]] }
  const integrationId = JSON.stringify(route.Properties.Target).match(
    /"Ref":"([^"]+)"/,
  )?.[1];
  const integrations = template.findResources(
    'AWS::ApiGatewayV2::Integration',
  ) as Resources;
  const uri = JSON.stringify(
    integrations[integrationId ?? ''].Properties.IntegrationUri,
  );
  return uri.match(/"Fn::GetAtt":\["([^"]+)"/)?.[1] ?? '';
}

describe.each(STAGES)('API (%s)', (stage) => {
  const template = templateFor(stage);
  const routes = Object.values(
    template.findResources('AWS::ApiGatewayV2::Route'),
  ) as Resources[string][];

  it('has the expected routes and no catch-all', () => {
    const keys = routes.map((route) => route.Properties.RouteKey).sort();
    expect(keys).toStrictEqual([
      'GET /health',
      'GET /me/card',
      'GET /me/qr',
      'GET /staff/me',
      'POST /staff/scan',
      'POST /staff/stamp',
    ]);
    expect(keys.join(' ')).not.toContain('{proxy+}');
  });

  it('the smoke test calls every signed-in route without a token (M10.3)', () => {
    const signedIn = routes
      .map((route) => route.Properties.RouteKey as string)
      .filter((key) => key !== 'GET /health')
      .sort();
    const smoked = PROTECTED_ROUTES.map(
      ([method, route]) => `${method} /${route}`,
    ).sort();
    expect(smoked).toStrictEqual(signedIn);
  });

  it('needs a Cognito token on every route except GET /health', () => {
    for (const route of routes) {
      const key = route.Properties.RouteKey;
      const type = route.Properties.AuthorizationType ?? 'NONE';
      expect(type, String(key)).toBe(key === 'GET /health' ? 'NONE' : 'JWT');
    }
  });

  it('requires the staff scope on every /staff route, and no scope elsewhere', () => {
    for (const route of routes) {
      const key = String(route.Properties.RouteKey);
      const scopes = route.Properties.AuthorizationScopes;
      if (key.includes(' /staff/')) {
        expect(scopes, key).toStrictEqual([STAFF_SCOPE]);
      } else {
        // Members have no scope: requiring one would lock them out.
        expect(scopes, key).toBeUndefined();
      }
    }
  });

  it('accepts only tokens from our user pool, made for the web client', () => {
    const authorizers = Object.values(
      template.findResources('AWS::ApiGatewayV2::Authorizer'),
    ) as Resources[string][];
    expect(authorizers).toHaveLength(1);
    const props = authorizers[0].Properties as {
      AuthorizerType: string;
      IdentitySource: string[];
      JwtConfiguration: { Audience: unknown[]; Issuer: unknown };
    };
    expect(props.AuthorizerType).toBe('JWT');
    expect(props.IdentitySource).toStrictEqual([
      '$request.header.Authorization',
    ]);
    expect(props.JwtConfiguration.Audience).toHaveLength(1);
    expect(JSON.stringify(props.JwtConfiguration.Audience)).toContain(
      'WebClient',
    );
    const issuer = JSON.stringify(props.JwtConfiguration.Issuer);
    expect(issuer).toContain('cognito-idp.ca-central-1.amazonaws.com/');
    expect(issuer).toContain('UserPool');
  });

  it('sends /me routes to the member function and /staff routes to the staff function', () => {
    for (const route of routes) {
      const key = String(route.Properties.RouteKey);
      const fnId = functionIdForRoute(template, key);
      if (key.includes(' /me/')) expect(fnId).toContain('MemberApiFn');
      if (key.includes(' /staff/')) expect(fnId).toContain('StaffApiFn');
    }
  });

  it('allows browser calls only from the web app (and localhost in dev)', () => {
    const [httpApi] = Object.values(
      template.findResources('AWS::ApiGatewayV2::Api'),
    ) as Resources[string][];
    const cors = httpApi.Properties.CorsConfiguration as {
      AllowOrigins: unknown[];
      AllowHeaders: string[];
    };
    const origins = JSON.stringify(cors.AllowOrigins);

    expect(origins).not.toContain('*');
    expect(origins).toContain('https://'); // the CloudFront address
    expect(cors.AllowOrigins).toHaveLength(stage === 'dev' ? 2 : 1);
    if (stage === 'dev') expect(origins).toContain(LOCAL_DEV_ORIGIN);
    else expect(origins).not.toContain('localhost');
    expect(cors.AllowHeaders.sort()).toStrictEqual([
      'authorization',
      'content-type',
    ]);
  });
});
