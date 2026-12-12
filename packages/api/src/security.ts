import { RateLimitError } from '@orven/core';

/**
 * Fixed-window in-memory rate limiter. Suitable for a single server process
 * (the self-hosted default). Multi-replica deployments need a shared store;
 * the interface allows swapping the implementation.
 */
export interface RateLimiter {
  /** Counts one hit for `key`; throws `RateLimitError` when over the limit. */
  hit(key: string): void;
  /** Throws `RateLimitError` when `key` is at the limit, without counting a hit. */
  check(key: string): void;
  /** Counts one hit for `key` without throwing (used to count failures only). */
  record(key: string): void;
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

  const retryAfter = (window: { start: number }, time: number) =>
    Math.max(1, Math.ceil((window.start + options.windowMs - time) / 1000));

  const current = (key: string, time: number) => {
    const window = windowsFor(key).get(key);
    return window && time - window.start < options.windowMs ? window : undefined;
  };

  const count = (key: string, time: number) => {
    const windows = windowsFor(key);
    let window = current(key, time);
    if (!window) {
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
    return window;
  };

  return {
    hit(key) {
      const time = now();
      const window = count(key, time);
      if (window.count > options.limit) throw new RateLimitError(retryAfter(window, time));
    },
    check(key) {
      const time = now();
      const window = current(key, time);
      if (window && window.count >= options.limit) {
        throw new RateLimitError(retryAfter(window, time));
      }
    },
    record(key) {
      count(key, now());
    },
    reset(key) {
      windowsFor(key).delete(key);
    },
  };
}

export const SESSION_COOKIE = 'orven_session';
/** Secure cookies use the `__Host-` prefix: host-only, path=/, HTTPS only. */
export const SECURE_SESSION_COOKIE = '__Host-orven_session';
/** Known-device cookie set after a password sign-in (P3-09, SEC-05). */
export const DEVICE_COOKIE = 'orven_device';
export const SECURE_DEVICE_COOKIE = '__Host-orven_device';
export const CSRF_HEADER = 'x-orven-csrf';
export const BRAND_HEADER = 'x-orven-brand';
export const LOCATION_HEADER = 'x-orven-location';
