/**
 * Storage port for fixed-window rate limiting (D10). The policy (limits,
 * refunds, failure handling) lives in the HTTP layer; a store only counts.
 * Implementations: in memory (`@orven/api`, one process) and PostgreSQL
 * (`@orven/database`, shared by every instance). A Redis adapter would
 * implement the same three operations.
 */
export interface RateLimitStore {
  /**
   * Atomically counts one hit for `key` in its current window and returns the
   * new count and the milliseconds until that window ends. When the previous
   * window has ended, a new one of `windowMs` starts with this hit. Concurrent
   * calls for one key must never lose a hit, also across processes.
   */
  increment(key: string, windowMs: number): Promise<{ count: number; resetInMs: number }>;
  /** Takes back one hit of the current window (never below zero, never a new window). */
  decrement(key: string): Promise<void>;
  /** Forgets the window of `key`. */
  delete(key: string): Promise<void>;
}
