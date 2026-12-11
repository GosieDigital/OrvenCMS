import { useSyncExternalStore } from 'react';

/**
 * Minimal History-API router. The admin has a handful of pages, so a routing
 * library would add weight without benefit. Paths inside the app ("/dishes")
 * are mapped to the deployment base (Vite `base`, "/admin/" in production).
 */
export const ROUTES = {
  dashboard: '/',
  organizations: '/organizations',
  locations: '/locations',
  dishes: '/dishes',
  content: '/content',
  contentType: '/content/:type',
  entry: '/content/:type/:entryId',
  media: '/media',
  members: '/members',
  settings: '/settings',
} as const;
export type RouteName = keyof typeof ROUTES;

export interface RouteMatch {
  name: RouteName;
  params: Record<string, string>;
}

/** Deployment base without the trailing slash: "" in dev, "/admin" in production. */
export function basePath(): string {
  return (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
}

/** App path ("/dishes") from a browser pathname ("/admin/dishes"). */
export function toAppPath(pathname: string, base = basePath()): string {
  const inside =
    base !== '' && (pathname === base || pathname.startsWith(`${base}/`))
      ? pathname.slice(base.length)
      : pathname;
  const path = inside === '' ? '/' : inside;
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** Browser href for an app path. */
export function href(path: string, base = basePath()): string {
  return `${base}${path}`;
}

export function matchRoute(path: string): RouteMatch | null {
  const normalized = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const segments = normalized.split('/').filter(Boolean);
  for (const [name, pattern] of Object.entries(ROUTES) as [RouteName, string][]) {
    const parts = pattern.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const matches = parts.every((part, index) => {
      const segment = segments[index] ?? '';
      if (part.startsWith(':')) {
        try {
          params[part.slice(1)] = decodeURIComponent(segment);
        } catch {
          return false;
        }
        return segment !== '';
      }
      return part === segment;
    });
    if (matches) return { name, params };
  }
  return null;
}

const NAVIGATE_EVENT = 'orven:navigate';

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const target = href(path);
  if (globalThis.location.pathname + globalThis.location.search === target) return;
  if (options.replace) globalThis.history.replaceState(null, '', target);
  else globalThis.history.pushState(null, '', target);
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

/** The current app path (without the deployment base). */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => toAppPath(globalThis.location.pathname));
}

export function useSearchParam(name: string): string | null {
  const search = useSyncExternalStore(subscribe, () => globalThis.location.search);
  return new URLSearchParams(search).get(name);
}
