import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start';
import { buildContentSecurityPolicy, generateNonce, NON_DOCUMENT_POLICY } from './lib/csp';
import { tabContextHeaders } from './lib/tab-context';

/**
 * Request-level security for every request the showcase server handles: pages and server
 * functions. Static assets are served before this runs.
 *
 * Keep both middlewares, in this order: the security headers wrap the CSRF check, so its 403
 * response carries them too. Once this file exists, TanStack Start no longer adds its default CSRF
 * middleware: removing `csrfMiddleware` here would leave every server function (sign-in and all
 * writes) open to cross-site requests. `src/start.test.ts` checks that it stays.
 */

/**
 * CSRF for server functions, the showcase's only state-changing endpoints.
 *
 * - `Sec-Fetch-Site` must be `same-origin` (every current browser sends it).
 * - Without it, `Origin` must equal the request origin; without that, `Referer` must.
 * - A request with none of the three is refused.
 *
 * Pages (`handlerType: 'router'`) are not checked: links from other sites must still open them,
 * and rendering a page changes nothing. The session cookie is also `SameSite=Lax`.
 */
export const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
  secFetchSite: 'same-origin',
  referer: true,
  allowRequestsWithoutOriginCheck: false,
});

/** Header values set on every response, whatever else its policy says. */
export const FRAME_PROTECTION_HEADERS = {
  // No site, this one included, may frame the showcase (clickjacking on sign-in and editors).
  'content-security-policy': "frame-ancestors 'none'",
  // For browsers without CSP Level 2.
  'x-frame-options': 'DENY',
} as const;

/**
 * Adds frame protection to a response's headers without weakening a policy the route set itself.
 * A route's own Content-Security-Policy (the `/uploads` route sends `default-src 'none'; sandbox`
 * so an uploaded SVG cannot run script) is kept and gets `frame-ancestors 'none'` appended,
 * unless it already says something about `frame-ancestors`. Replacing it would drop `sandbox`.
 */
export function applyFrameProtection(headers: Headers): void {
  const existing = headers.get('content-security-policy')?.trim();
  if (!existing) {
    headers.set('content-security-policy', FRAME_PROTECTION_HEADERS['content-security-policy']);
  } else if (!/(^|;)\s*frame-ancestors(\s|;|$)/i.test(existing)) {
    headers.set(
      'content-security-policy',
      `${existing.replace(/;\s*$/, '')}; ${FRAME_PROTECTION_HEADERS['content-security-policy']}`,
    );
  }
  if (!headers.has('x-frame-options')) {
    headers.set('x-frame-options', FRAME_PROTECTION_HEADERS['x-frame-options']);
  }
}

export interface SecurityHeaderOptions {
  /** This response's nonce: the one the router put on its scripts and styles. */
  nonce: string;
  /** Extra image origins (connected mode: the API's media origins). */
  imageOrigins: readonly string[];
  /**
   * Enforce the policy (production builds). Otherwise it is sent as
   * `Content-Security-Policy-Report-Only`: the Vite dev server injects scripts without a nonce.
   * Frame protection is enforced either way.
   */
  enforce: boolean;
}

/**
 * Sets the security headers on one response.
 *
 * - A response that already has a Content-Security-Policy (a route's own, such as `/uploads`)
 *   keeps it; only frame protection is added ({@link applyFrameProtection}).
 * - An HTML document gets the page policy (`src/lib/csp.ts`) with this response's nonce.
 * - Anything else (server-function results, the CSRF 403) loads nothing and gets a policy that
 *   allows nothing.
 *
 * Every response also gets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
 * `Referrer-Policy: same-origin` (no page path, preview id included, leaves for another origin).
 */
export function applySecurityHeaders(headers: Headers, options: SecurityHeaderOptions): void {
  headers.set('x-content-type-options', 'nosniff');
  if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'same-origin');
  if (headers.has('content-security-policy')) {
    applyFrameProtection(headers);
    return;
  }
  const isDocument = /^\s*text\/html\b/i.test(headers.get('content-type') ?? '');
  const policy = isDocument
    ? buildContentSecurityPolicy({ nonce: options.nonce, imageOrigins: options.imageOrigins })
    : NON_DOCUMENT_POLICY;
  if (options.enforce) {
    headers.set('content-security-policy', policy);
  } else {
    headers.set('content-security-policy-report-only', policy);
  }
  applyFrameProtection(headers);
}

/**
 * Content-Security-Policy and frame protection for every response this server sends: pages,
 * server functions, server routes such as `/uploads`, and the CSRF 403. The nonce goes into the
 * request context, where `getRouter` (`src/router.tsx`) reads it for the scripts and styles it
 * renders. OrvenCMS media responses are not affected; they come from the API.
 */
export const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const nonce = generateNonce();
  const result = await next({ context: { cspNonce: nonce } });
  const { getShowcaseConfig, isProductionRuntime } = await import('./server/config.server');
  const config = getShowcaseConfig();
  applySecurityHeaders(result.response.headers, {
    nonce,
    imageOrigins: config.mode === 'connected' ? config.mediaOrigins : [],
    enforce: isProductionRuntime(process.env),
  });
  return result;
});

/**
 * Sends the tab's organization and user with every server-function call from the browser
 * (`src/lib/tab-context.ts`). Client side only: during SSR there is no tab yet, and the server
 * uses the cookies.
 */
export const tabContextMiddleware = createMiddleware({ type: 'function' }).client(({ next }) =>
  next({ headers: tabContextHeaders() }),
);

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeadersMiddleware, csrfMiddleware],
  functionMiddleware: [tabContextMiddleware],
}));
