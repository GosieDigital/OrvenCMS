import { UNKNOWN_CLIENT_IP, parseIp } from '../client-ip.server';

/**
 * The showcase's own sign-in pre-limit (Phase 3A.2, S2): a per-visitor budget of failed sign-in
 * attempts, checked before the attempt reaches OrvenCMS.
 *
 * It is an extra layer in front of OrvenCMS, never a replacement: OrvenCMS still applies its
 * per-IP limiter and its per-account lockout. What it adds is that one visitor spends at most
 * `limit` failures per window of OrvenCMS's budgets.
 *
 * What it does **not** do: stop one visitor from locking another person's account. OrvenCMS
 * counts failures per account since the last successful sign-in, with no time window, so a
 * visitor who waits out this window can keep adding failures until the account locks. Only a
 * browser with a known-device cookie for that account keeps signing in then (ADR-0002). See
 * `docs/SECURITY-BACKLOG.md` (B7) for the core change that would close this.
 *
 * - Keyed by the visitor's address as resolved through the trusted-proxy allowlist, never by a
 *   cookie: clearing cookies or restarting the browser does not reset it. IPv6 addresses are
 *   grouped by /64, the usual allocation to one subscriber, so one host cannot rotate through
 *   its own addresses. Visitors whose address is unknown share one strict bucket.
 * - Every attempt reserves a slot before OrvenCMS is called (so concurrent attempts cannot
 *   overshoot); a successful sign-in gives its slot back. Failures stay counted until the window
 *   ends. A known-device cookie earns no exemption: the showcase cannot tell a real device from
 *   a forged one, only OrvenCMS can.
 * - In memory, per process: a restart forgets the counts and several showcase instances each
 *   keep their own. OrvenCMS's own limits stay in force behind it. The table is bounded: when it
 *   is full of live entries, the oldest visitor entry is evicted. Filling it takes `maxKeys`
 *   distinct addresses (or /64s), and someone with that many already has that many budgets;
 *   a shared overflow bucket would instead let them lock every new visitor out.
 */

export interface SignInLimitOptions {
  /** Failed attempts allowed per visitor and window. */
  limit: number;
  windowMs: number;
  /** Visitors tracked at most; beyond that, the oldest entry is evicted. */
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
  /** Entries evicted because the table was full: a rise means many distinct addresses. */
  evicted: number;
  /** Attempts counted in the shared bucket for visitors without a known address. */
  unknownVisitor: number;
  /** Buckets currently tracked. */
  tracked: number;
}

export type SignInReservation =
  | { ok: true; release: () => void }
  | { ok: false; retryAfterSeconds: number; bucket: 'visitor' | 'unknown' };

export interface SignInLimiter {
  /** Reserves one attempt for the visitor (their resolved address). */
  reserve: (visitor: string) => SignInReservation;
  metrics: () => SignInLimitMetrics;
}

interface Window {
  count: number;
  resetAt: number;
}

/** The eight 16-bit groups of an IPv6 address, or null. Accepts `::` and a trailing IPv4. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const numbers = groups.map((group) => Number.parseInt(group, 16));
  return numbers.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? numbers : null;
}

/** The limiter key for a resolved visitor address: IPv4 as is, IPv6 by its /64. */
export function visitorKey(visitor: string): string {
  if (visitor === UNKNOWN_CLIENT_IP) return UNKNOWN_CLIENT_IP;
  const parsed = parseIp(visitor);
  if (!parsed) return UNKNOWN_CLIENT_IP;
  if (parsed.family === 'ipv4') return parsed.address;
  const groups = ipv6Groups(parsed.address);
  if (!groups) return UNKNOWN_CLIENT_IP;
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}

export function createSignInLimiter(options: SignInLimitOptions): SignInLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? 10_000;
  const windows = new Map<string, Window>();
  const counters = { allowed: 0, limited: 0, refunded: 0, evicted: 0, unknownVisitor: 0 };

  const prune = (at: number) => {
    for (const [key, window] of windows) if (window.resetAt <= at) windows.delete(key);
  };

  const makeRoom = (at: number) => {
    if (windows.size < maxKeys) return;
    prune(at);
    // Still full of live entries: evict the oldest visitor (Map order is insertion order).
    // The shared unknown bucket is never evicted, so it cannot be reset this way.
    for (const key of windows.keys()) {
      if (windows.size < maxKeys) break;
      if (key === UNKNOWN_CLIENT_IP) continue;
      windows.delete(key);
      counters.evicted += 1;
    }
  };

  return {
    reserve(visitor) {
      const at = now();
      const key = visitorKey(visitor);
      const bucket = key === UNKNOWN_CLIENT_IP ? 'unknown' : 'visitor';
      let window = windows.get(key);
      if (!window || window.resetAt <= at) {
        if (!window) makeRoom(at);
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
