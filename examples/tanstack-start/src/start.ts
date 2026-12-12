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
 * Clickjacking protection. Only `frame-ancestors`: a full Content-Security-Policy would also
 * govern scripts and images (media loads from the OrvenCMS API origin), and is a separate
 * decision. OrvenCMS media responses are not affected; they come from the API.
 */
export const frameProtectionMiddleware = createMiddleware().server(async ({ next }) => {
  const result = await next();
  for (const [name, value] of Object.entries(FRAME_PROTECTION_HEADERS)) {
    result.response.headers.set(name, value);
  }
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
  requestMiddleware: [csrfMiddleware, frameProtectionMiddleware],
  functionMiddleware: [tabContextMiddleware],
}));
