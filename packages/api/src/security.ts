import { RateLimitError } from '@orven/core';

/**
 * Fixed-window in-memory rate limiter. Suitable for a single server process
 * (the self-hosted default). Multi-replica deployments need a shared store;
 * the interface allows swapping the implementation.
 */
export interface RateLimiter {
  /** Counts one hit for `key`; throws `RateLimitError` when over the limit. */
  hit(key: string): void;
  reset(key: string): void;
}

export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
  /** Upper bound on tracked keys, to keep memory bounded under attack. */
  maxKeys?: number;
}): RateLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? 10_000;
  const windows = new Map<string, { start: number; count: number }>();

  const sweep = (time: number) => {
    for (const [key, window] of windows) {
      if (time - window.start >= options.windowMs) windows.delete(key);
    }
  };

  return {
    hit(key) {
      const time = now();
      let window = windows.get(key);
      if (!window || time - window.start >= options.windowMs) {
        if (windows.size >= maxKeys) sweep(time);
        if (windows.size >= maxKeys) {
          // Still full: fail closed for new keys rather than grow without bound.
          throw new RateLimitError(Math.ceil(options.windowMs / 1000));
        }
        window = { start: time, count: 0 };
        windows.set(key, window);
      }
      window.count += 1;
      if (window.count > options.limit) {
        throw new RateLimitError(
          Math.max(1, Math.ceil((window.start + options.windowMs - time) / 1000)),
        );
      }
    },
    reset(key) {
      windows.delete(key);
    },
  };
}

export const SESSION_COOKIE = 'orven_session';
/** Secure cookies use the `__Host-` prefix: host-only, path=/, HTTPS only. */
export const SECURE_SESSION_COOKIE = '__Host-orven_session';
export const CSRF_HEADER = 'x-orven-csrf';
export const BRAND_HEADER = 'x-orven-brand';
export const LOCATION_HEADER = 'x-orven-location';
