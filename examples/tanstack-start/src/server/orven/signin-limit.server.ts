import { UNKNOWN_CLIENT_IP } from '../client-ip.server';

/**
 * The showcase's own sign-in pre-limit (Phase 3A.2, S2): a per-visitor budget of failed sign-in
 * attempts, checked before the attempt reaches OrvenCMS.
 *
 * It is an extra layer in front of OrvenCMS, never a replacement: OrvenCMS still applies its
 * per-IP limiter, its per-account lockout and its shared store (core ADRs 0018, 0019). What it
 * adds is that one visitor cannot spend the whole OrvenCMS budget, and cannot lock another
 * person's account alone (OrvenCMS locks after 10 failures; the default here is 5 per visitor).
 *
 * - Keyed by the visitor's address as resolved through the trusted-proxy allowlist, never by a
 *   cookie: clearing cookies or restarting the browser does not reset it. Visitors whose address
 *   is unknown share one strict bucket.
 * - Every attempt reserves a slot before OrvenCMS is called (so concurrent attempts cannot
 *   overshoot); a successful sign-in gives its slot back. Failures stay counted until the window
 *   ends. A known-device cookie earns no exemption: the showcase cannot tell a real device from
 *   a forged one, only OrvenCMS can.
 * - In memory, per process: a restart forgets the counts and several showcase instances each
 *   keep their own. That is acceptable only because OrvenCMS's limits (shared, persistent) stay
 *   in force behind it. The number of tracked visitors is bounded; when the table is full, new
 *   visitors share one overflow bucket instead of going unlimited.
 */

export const OVERFLOW_BUCKET = 'overflow';

export interface SignInLimitOptions {
  /** Failed attempts allowed per visitor and window. */
  limit: number;
  windowMs: number;
  /** Visitors tracked at most; beyond that, new visitors share the overflow bucket. */
  maxKeys?: number;
  now?: () => number;
}

/** In-process counters for monitoring. They hold no addresses. */
export interface SignInLimitMetrics {
  /** Attempts let through to OrvenCMS. */
  allowed: number;
  /** Attempts refused by the pre-limit. */
  limited: number;
  /** Slots given back after a successful sign-in. */
  refunded: number;
  /** Attempts counted in the overflow bucket because the table was full. */
  overflowed: number;
  /** Attempts counted in the shared bucket for visitors without a known address. */
  unknownVisitor: number;
  /** Buckets currently tracked. */
  tracked: number;
}

export type SignInReservation =
  | { ok: true; release: () => void }
  | { ok: false; retryAfterSeconds: number; bucket: 'visitor' | 'unknown' | 'overflow' };

export interface SignInLimiter {
  /** Reserves one attempt for the visitor (their resolved address). */
  reserve: (visitor: string) => SignInReservation;
  metrics: () => SignInLimitMetrics;
}

interface Window {
  count: number;
  resetAt: number;
}

export function createSignInLimiter(options: SignInLimitOptions): SignInLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? 10_000;
  const windows = new Map<string, Window>();
  const counters = { allowed: 0, limited: 0, refunded: 0, overflowed: 0, unknownVisitor: 0 };

  const prune = (at: number) => {
    for (const [key, window] of windows) if (window.resetAt <= at) windows.delete(key);
  };

  const bucketFor = (visitor: string, at: number): string => {
    if (windows.has(visitor)) return visitor;
    if (windows.size >= maxKeys) prune(at);
    // Full of live visitors: share one bucket rather than track without bound or let through.
    return windows.size >= maxKeys ? OVERFLOW_BUCKET : visitor;
  };

  return {
    reserve(visitor) {
      const at = now();
      const key = bucketFor(visitor, at);
      const bucket =
        key === OVERFLOW_BUCKET
          ? 'overflow'
          : visitor === UNKNOWN_CLIENT_IP
            ? 'unknown'
            : 'visitor';
      let window = windows.get(key);
      if (!window || window.resetAt <= at) {
        window = { count: 0, resetAt: at + options.windowMs };
        windows.set(key, window);
      }
      if (window.count >= options.limit) {
        counters.limited += 1;
        return {
          ok: false,
          retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - at) / 1000)),
          bucket,
        };
      }
      window.count += 1;
      counters.allowed += 1;
      if (bucket === 'overflow') counters.overflowed += 1;
      if (bucket === 'unknown') counters.unknownVisitor += 1;
      const reserved = window;
      let released = false;
      return {
        ok: true,
        release: () => {
          // Only once, and only into the window it was taken from: a refund never raises a
          // later window's budget.
          if (released || windows.get(key) !== reserved || reserved.count === 0) return;
          released = true;
          reserved.count -= 1;
          counters.refunded += 1;
        },
      };
    },
    metrics: () => ({ ...counters, tracked: windows.size }),
  };
}

let shared: { limiter: SignInLimiter; options: string } | undefined;

/** The process-wide pre-limit for the configured thresholds. */
export function getSignInLimiter(config: { signInLimit: { limit: number; windowMs: number } }) {
  const options = JSON.stringify(config.signInLimit);
  if (shared?.options !== options) {
    shared = { limiter: createSignInLimiter(config.signInLimit), options };
  }
  return shared.limiter;
}
