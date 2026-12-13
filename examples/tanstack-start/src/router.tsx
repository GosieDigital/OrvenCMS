import './lib/zod-config';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { createRouter, isRedirect } from '@tanstack/react-router';
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query';
import { createIsomorphicFn, getGlobalStartContext } from '@tanstack/react-start';
import { routeTree } from './routeTree.gen';
import { RouteError } from './components/app/route-states';
import { NotFound } from './components/app/not-found';
import { isSessionChanged, signInReason, withReturnPath } from './lib/session-redirect';
import { recoverSession } from './lib/session-recovery';

export interface RouterContext {
  queryClient: QueryClient;
}

/**
 * Server rendering only: this request's Content-Security-Policy nonce, chosen by
 * `securityHeadersMiddleware` (`src/start.ts`), which also sends it in the header. The router
 * puts it on every script and style it renders (theme boot script, hydration data, CSS links).
 *
 * Start also builds a router outside any request context (to serialize a redirect a server
 * function threw); that router renders no HTML and gets no nonce. Inside a request the nonce
 * must be there. Either way the failure is closed: a page rendered without the nonce does not
 * hydrate under the enforced policy, it never loosens it.
 */
const getSsrOptions = createIsomorphicFn().server(() => {
  let context: { cspNonce?: unknown } | undefined;
  try {
    context = getGlobalStartContext();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('No Start context found')) {
      return undefined;
    }
    throw error;
  }
  if (typeof context?.cspNonce !== 'string') {
    throw new Error('No CSP nonce: securityHeadersMiddleware must run before the router.');
  }
  return { nonce: context.cspNonce };
});

export function getRouter() {
  // Redirects thrown by server functions that a query or mutation called. Route loaders handle
  // their own. In connected mode a sign-in redirect means the visitor's OrvenCMS session is
  // gone: it gets the current page as its return path, skips an editor's "leave without
  // saving?" prompt (nothing can be saved without a session), and drops every cached response
  // of the ended session once the sign-in page is showing. This replaces the SSR Query
  // integration's own redirect handling (`handleRedirects: false` below), which would navigate
  // first, without the return path and through the prompt. A redirect to `/session-changed`
  // (another tab changed the account, or this tab's organization is gone) is handled the same
  // way, without a return path: the cached data belongs to a context this tab no longer has.
  let endingSession = false;
  const onError = (error: unknown) => {
    if (typeof window === 'undefined' || !isRedirect(error)) return;
    const reason = signInReason(error);
    // An editor with unsaved changes asks for the password in place instead (F5).
    if (reason && recoverSession(reason)) return;
    if (!reason && !isSessionChanged(error)) {
      error.options._fromLocation = router.state.location;
      void router.navigate(router.resolveRedirect(error).options);
      return;
    }
    if (endingSession) return;
    endingSession = true;
    const target = withReturnPath(error, router.state.location.href);
    void router.navigate({ ...target.options, replace: true, ignoreBlocker: true }).finally(() => {
      queryClient.clear();
      endingSession = false;
    });
  };
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Loaders prefetch with ensureQueryData; components then read the cache without a
        // second request. Thirty seconds keeps tab switches instant without going stale.
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    // Query owns caching; the router should always ask it.
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
    ssr: getSsrOptions(),
  });

  // Dehydrates the queries a loader filled on the server and hydrates them on the client, and
  // wraps the app in <QueryClientProvider>. Redirects are handled by onError above.
  setupRouterSsrQueryIntegration({ router, queryClient, handleRedirects: false });

  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface StaticDataRouteOption {
    /** Label used by the header breadcrumbs. */
    crumb?: string;
  }
}
