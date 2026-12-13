import { describe, expect, it } from 'vitest';
import {
  FRAME_PROTECTION_HEADERS,
  applyFrameProtection,
  csrfMiddleware,
  frameProtectionMiddleware,
  startInstance,
  tabContextMiddleware,
} from './start';

/**
 * Guards the explicit request middleware. With a `src/start.ts`, TanStack Start uses exactly the
 * middleware listed there: dropping the CSRF middleware would silently open every server
 * function to cross-site requests. The behaviour itself is covered end to end in
 * `e2e/security.spec.ts`.
 */
describe('start instance', () => {
  it('runs frame protection around the CSRF middleware', async () => {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware ?? [];
    expect(middleware).toHaveLength(2);
    // Frame protection wraps the CSRF middleware, so its 403 carries the headers too.
    expect(middleware[0]).toBe(frameProtectionMiddleware);
    expect(middleware[1]).toBe(csrfMiddleware);
    // TanStack Start recognises its CSRF middleware by this marker (outside production).
    expect(Symbol.for('tanstack-start:csrf-middleware') in csrfMiddleware).toBe(true);
  });

  it('sends the tab context with every server function', async () => {
    const options = await startInstance.getOptions();
    expect(options.functionMiddleware).toEqual([tabContextMiddleware]);
  });

  it('forbids framing by any site', () => {
    expect(FRAME_PROTECTION_HEADERS['content-security-policy']).toBe("frame-ancestors 'none'");
    expect(FRAME_PROTECTION_HEADERS['x-frame-options']).toBe('DENY');
  });
});

describe('applyFrameProtection', () => {
  it('sets both headers on a response without them', () => {
    const headers = new Headers();
    applyFrameProtection(headers);
    expect(headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(headers.get('x-frame-options')).toBe('DENY');
  });

  it("keeps a route's own policy (the uploads sandbox) and appends frame-ancestors", () => {
    const headers = new Headers({
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox;",
    });
    applyFrameProtection(headers);
    expect(headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
    );
  });

  it('leaves a policy that already sets frame-ancestors alone', () => {
    const policy = "default-src 'none'; sandbox; frame-ancestors 'none'";
    const headers = new Headers({ 'content-security-policy': policy, 'x-frame-options': 'DENY' });
    applyFrameProtection(headers);
    expect(headers.get('content-security-policy')).toBe(policy);
    expect(headers.get('x-frame-options')).toBe('DENY');
  });
});

/**
 * Behaviour of the configured CSRF middleware, run directly. These pin the options in
 * `start.ts`: allowing requests without an origin check, widening `secFetchSite`, turning off
 * `referer` or dropping the server-function filter each make one of these fail.
 */
describe('csrfMiddleware', () => {
  const ORIGIN = 'https://showcase.example';
  const NEXT = Symbol('next');

  type Run = (ctx: {
    request: Request;
    handlerType: 'serverFn' | 'router';
    next: () => unknown;
  }) => unknown;
  const run = csrfMiddleware.options.server as unknown as Run;

  async function call(
    headers: Record<string, string>,
    handlerType: 'serverFn' | 'router' = 'serverFn',
  ): Promise<'allowed' | number> {
    const request = new Request(`${ORIGIN}/_serverFn/abc`, { method: 'POST', headers });
    const result = await run({ request, handlerType, next: () => NEXT });
    if (result === NEXT) return 'allowed';
    if (result instanceof Response) return result.status;
    throw new Error('unexpected middleware result');
  }

  it('allows same-origin server-function calls', async () => {
    expect(await call({ 'sec-fetch-site': 'same-origin' })).toBe('allowed');
    expect(await call({ origin: ORIGIN })).toBe('allowed');
    expect(await call({ referer: `${ORIGIN}/editor/1` })).toBe('allowed');
  });

  it('refuses cross-site and same-site calls by Sec-Fetch-Site, even with a matching Origin', async () => {
    expect(await call({ 'sec-fetch-site': 'cross-site' })).toBe(403);
    expect(await call({ 'sec-fetch-site': 'same-site' })).toBe(403);
    expect(await call({ 'sec-fetch-site': 'none' })).toBe(403);
    expect(await call({ 'sec-fetch-site': 'cross-site', origin: ORIGIN })).toBe(403);
  });

  it('refuses a foreign Origin or Referer', async () => {
    expect(await call({ origin: 'https://evil.example' })).toBe(403);
    expect(await call({ origin: 'null' })).toBe(403);
    expect(await call({ referer: 'https://evil.example/' })).toBe(403);
    // A prefix of the origin is not the origin.
    expect(await call({ referer: `${ORIGIN}.evil.example/` })).toBe(403);
  });

  it('refuses a call that carries no origin information at all', async () => {
    expect(await call({})).toBe(403);
  });

  it('does not check page requests, so links from other sites still open pages', async () => {
    expect(await call({ 'sec-fetch-site': 'cross-site' }, 'router')).toBe('allowed');
  });
});
