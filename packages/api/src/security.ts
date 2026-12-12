import { RateLimitError, ServiceUnavailableError, type RateLimitStore } from '@orven/core';

/**
 * Fixed-window rate limiting (D10). The limiter holds the policy: limits,
 * refunds and what happens when the store fails. The store only counts: in
 * memory for one process ({@link createMemoryRateLimitStore}), or shared by all
 * instances (`createPostgresRateLimitStore` in `@orven/database`).
 *
 * Failure policy: a store that cannot count fails the attempt closed (503),
 * never open. A refund or reset that fails leaves the hit counted (stricter).
 */
export interface RateLimiter {
  /**
   * Counts one hit for `key`. Rejects with `RateLimitError` when over the
   * limit, and with `ServiceUnavailableError` when the store cannot count.
   */
  hit(key: string): Promise<void>;
  /**
   * Takes back one hit of the current window (for an attempt that succeeded),
   * so only failures use up the budget while every attempt is still counted
   * before it runs. Never rejects: on a store failure the hit stays counted.
   */
  refund(key: string): Promise<void>;
  /** Forgets the window of `key`. Never rejects: on a store failure it stays. */
  reset(key: string): Promise<void>;
}

/** Monitoring hook: one event per refused hit or store failure. Keys are never included. */
export type RateLimitEvent =
  | { type: 'limited'; keyClass: string; retryAfterSeconds: number }
  | {
      type: 'store_failed';
      keyClass: string;
      operation: 'hit' | 'refund' | 'reset';
      error: unknown;
    };

/** The part of a key before the first `:` (e.g. `login-ip`), safe to log. */
export function keyClassOf(key: string): string {
  const index = key.indexOf(':');
  return index === -1 ? '' : key.slice(0, index);
}

/** Seconds a client waits after a store failure before trying again. */
export const STORE_FAILURE_RETRY_SECONDS = 5;

export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  /** Defaults to an in-memory store for this limiter alone (one process). */
  store?: RateLimitStore;
  /** Clock and key bound of the default in-memory store. */
  now?: () => number;
  maxKeys?: number;
  onEvent?: (event: RateLimitEvent) => void;
}): RateLimiter {
  const store =
    options.store ??
    createMemoryRateLimitStore({
      ...(options.now && { now: options.now }),
      ...(options.maxKeys !== undefined && { maxKeys: options.maxKeys }),
    });
  const emit = (event: RateLimitEvent) => {
    try {
      options.onEvent?.(event);
    } catch {
      // Monitoring must never change the outcome of a request.
    }
  };
  const failed = (key: string, operation: 'hit' | 'refund' | 'reset', error: unknown) =>
    emit({ type: 'store_failed', keyClass: keyClassOf(key), operation, error });

  return {
    async hit(key) {
      let window: { count: number; resetInMs: number };
      try {
        window = await store.increment(key, options.windowMs);
      } catch (error) {
        failed(key, 'hit', error);
        throw new ServiceUnavailableError(undefined, {
          cause: error,
          retryAfterSeconds: STORE_FAILURE_RETRY_SECONDS,
        });
      }
      if (window.count > options.limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil(window.resetInMs / 1000));
        emit({ type: 'limited', keyClass: keyClassOf(key), retryAfterSeconds });
        throw new RateLimitError(retryAfterSeconds);
      }
    },
    async refund(key) {
      try {
        await store.decrement(key);
      } catch (error) {
        failed(key, 'refund', error);
      }
    },
    async reset(key) {
      try {
        await store.delete(key);
      } catch (error) {
        failed(key, 'reset', error);
      }
    },
  };
}

interface MemoryWindow {
  endsAt: number;
  count: number;
}

/**
 * In-memory store for a single server process (development, tests, and the
 * HTTP layer's default). Counts are lost on restart and not shared between
 * instances; the server refuses it in production.
 */
export function createMemoryRateLimitStore(
  options: {
    now?: () => number;
    /**
     * Upper bound on tracked keys per key class (the part before the first
     * `:`, e.g. `login-ip`), to keep memory bounded under attack. When a class
     * is full, its oldest window is evicted: flooding one class (e.g. rotating
     * IPs) can neither lock everyone out nor evict the windows of another class.
     */
    maxKeys?: number;
  } = {},
): RateLimitStore {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? 10_000;
  const classes = new Map<string, Map<string, MemoryWindow>>();

  const windowsFor = (key: string) => {
    const name = keyClassOf(key);
    let windows = classes.get(name);
    if (!windows) {
      windows = new Map();
      classes.set(name, windows);
    }
    return windows;
  };

  const current = (key: string, time: number) => {
    const window = windowsFor(key).get(key);
    return window && time < window.endsAt ? window : undefined;
  };

  return {
    increment(key, windowMs) {
      const time = now();
      const windows = windowsFor(key);
      let window = current(key, time);
      if (!window) {
        windows.delete(key);
        if (windows.size >= maxKeys) {
          for (const [other, candidate] of windows) {
            if (time >= candidate.endsAt) windows.delete(other);
          }
        }
        // Still full: evict the oldest window (Map keeps insertion order).
        while (windows.size >= maxKeys) {
          const oldest = windows.keys().next();
          if (oldest.done === true) break;
          windows.delete(oldest.value);
        }
        window = { endsAt: time + windowMs, count: 0 };
        windows.set(key, window);
      }
      window.count += 1;
      return Promise.resolve({ count: window.count, resetInMs: window.endsAt - time });
    },
    decrement(key) {
      const window = current(key, now());
      if (window && window.count > 0) window.count -= 1;
      return Promise.resolve();
    },
    delete(key) {
      windowsFor(key).delete(key);
      return Promise.resolve();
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
