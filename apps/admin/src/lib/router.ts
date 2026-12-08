import { useSyncExternalStore } from 'react';

/**
 * Minimal History-API router. The admin has a handful of top-level pages, so
 * a routing library would add weight without benefit.
 */
export const ROUTES = ['/', '/organizations', '/locations', '/dishes', '/settings'] as const;
export type RoutePath = (typeof ROUTES)[number];

export function matchRoute(pathname: string): RoutePath | null {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (ROUTES as readonly string[]).includes(normalized) ? (normalized as RoutePath) : null;
}

const NAVIGATE_EVENT = 'orven:navigate';

export function navigate(path: RoutePath): void {
  if (globalThis.location.pathname === path) return;
  globalThis.history.pushState(null, '', path);
  globalThis.dispatchEvent(new Event(NAVIGATE_EVENT));
}

function subscribe(listener: () => void): () => void {
  globalThis.addEventListener('popstate', listener);
  globalThis.addEventListener(NAVIGATE_EVENT, listener);
  return () => {
    globalThis.removeEventListener('popstate', listener);
    globalThis.removeEventListener(NAVIGATE_EVENT, listener);
  };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => globalThis.location.pathname);
}
