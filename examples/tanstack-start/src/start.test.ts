import { describe, expect, it } from 'vitest';
import {
  FRAME_PROTECTION_HEADERS,
  applyFrameProtection,
  csrfMiddleware,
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
  it('runs the CSRF middleware first, then frame protection', async () => {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware ?? [];
    expect(middleware).toHaveLength(2);
    expect(middleware[0]).toBe(csrfMiddleware);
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
