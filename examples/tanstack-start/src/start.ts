import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start';
import { tabContextHeaders } from './lib/tab-context';

/**
 * Request-level security for every request the showcase server handles: pages and server
 * functions. Static assets are served before this runs.
 *
 * Keep both middlewares. Once this file exists, TanStack Start no longer adds its default CSRF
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

/** Header values set on every page and server function response. */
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

/**
 * Clickjacking protection for every response that passes through request middleware: pages,
 * server functions, server routes such as `/uploads`, and the CSRF middleware's 403, which it
 * returns without calling the rest of the chain, so this middleware is listed first and wraps
 * it. Static build assets are served before request middleware and get no frame headers; they
 * are scripts, styles and fonts, not documents. Only `frame-ancestors`: a full Content-Security-Policy would
 * also govern scripts and images (media loads from the OrvenCMS API origin), and is a separate
 * decision. OrvenCMS media responses are not affected; they come from the API.
 */
export const frameProtectionMiddleware = createMiddleware().server(async ({ next }) => {
  const result = await next();
  applyFrameProtection(result.response.headers);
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
  // Frame protection first: it wraps the CSRF refusal too. The CSRF check still runs before
  // any server function or route handler.
  requestMiddleware: [frameProtectionMiddleware, csrfMiddleware],
  functionMiddleware: [tabContextMiddleware],
}));
