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
  /**
   * Upper bound on tracked keys per key class (the part before the first
   * `:`, e.g. `login-ip` or `login-email`), to keep memory bounded under
   * attack. When a class is full, its oldest window is evicted: flooding one
   * class (e.g. rotating IPs) can neither lock everyone out nor evict the
   * windows of another class.
   */
  maxKeys?: number;
}): RateLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? 10_000;
  const classes = new Map<string, Map<string, { start: number; count: number }>>();

  const windowsFor = (key: string) => {
    const name = key.includes(':') ? key.slice(0, key.indexOf(':')) : '';
    let windows = classes.get(name);
    if (!windows) {
      windows = new Map();
      classes.set(name, windows);
    }
    return windows;
  };

  const sweep = (windows: Map<string, { start: number; count: number }>, time: number) => {
    for (const [key, window] of windows) {
      if (time - window.start >= options.windowMs) windows.delete(key);
    }
  };

  return {
    hit(key) {
      const time = now();
      const windows = windowsFor(key);
      let window = windows.get(key);
      if (!window || time - window.start >= options.windowMs) {
        windows.delete(key);
        if (windows.size >= maxKeys) sweep(windows, time);
        // Still full: evict the oldest window (Map keeps insertion order).
        while (windows.size >= maxKeys) {
          const oldest = windows.keys().next();
          if (oldest.done === true) break;
          windows.delete(oldest.value);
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
      windowsFor(key).delete(key);
    },
  };
}

export const SESSION_COOKIE = 'orven_session';
/** Secure cookies use the `__Host-` prefix: host-only, path=/, HTTPS only. */
export const SECURE_SESSION_COOKIE = '__Host-orven_session';
export const CSRF_HEADER = 'x-orven-csrf';
export const BRAND_HEADER = 'x-orven-brand';
export const LOCATION_HEADER = 'x-orven-location';
