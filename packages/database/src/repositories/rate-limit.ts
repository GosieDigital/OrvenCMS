import { createHash } from 'node:crypto';
import type { RateLimitStore } from '@orven/core';
import { sql } from 'kysely';
import type { OrvenKysely } from '../connection.js';

/**
 * Stored key: the class in clear text (for operators and monitoring) and a
 * SHA-256 of the rest, so client IPs and user ids are not kept at rest.
 */
export function storedRateLimitKey(key: string): string {
  const index = key.indexOf(':');
  const keyClass = index === -1 ? '' : key.slice(0, index).slice(0, 64);
  const digest = createHash('sha256').update(key).digest('base64url');
  return `${keyClass}:${digest}`;
}

/**
 * Rate-limit counters shared by every server instance (D10, ADR 0019).
 *
 * - Atomic: one `INSERT … ON CONFLICT DO UPDATE` per hit; PostgreSQL's row lock
 *   serializes concurrent hits on a key, also across instances.
 * - One clock: windows are computed with the database's `now()`, so instances
 *   with skewed clocks still agree on when a window ends.
 * - Errors propagate: the limiter turns them into a closed failure (503).
 */
export function createPostgresRateLimitStore(db: OrvenKysely): RateLimitStore & {
  /** Deletes windows that ended more than `graceMs` ago. Returns how many. */
  prune(options?: { graceMs?: number; batchSize?: number }): Promise<number>;
} {
  return {
    async increment(key, windowMs) {
      if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
        throw new RangeError('windowMs must be a positive integer');
      }
      const stored = storedRateLimitKey(key);
      const result = await sql<{ hits: number; resetInMs: number }>`
        INSERT INTO rate_limit_counters AS c (key, hits, window_ends_at)
        VALUES (${stored}, 1, now() + make_interval(secs => ${windowMs}::double precision / 1000))
        ON CONFLICT (key) DO UPDATE SET
          hits = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE LEAST(c.hits, 2147483646) + 1 END,
          window_ends_at = CASE
            WHEN c.window_ends_at <= now() THEN EXCLUDED.window_ends_at
            ELSE c.window_ends_at
          END
        RETURNING
          hits,
          GREATEST(0, EXTRACT(EPOCH FROM (window_ends_at - now())) * 1000)::double precision
            AS "resetInMs"`.execute(db);
      const row = result.rows[0];
      if (!row) throw new Error('rate limit counter was not returned');
      return { count: row.hits, resetInMs: row.resetInMs };
    },
    async decrement(key) {
      await db
        .updateTable('rateLimitCounters')
        .set({ hits: sql<number>`hits - 1` })
        .where('key', '=', storedRateLimitKey(key))
        .where('hits', '>', 0)
        .where('windowEndsAt', '>', sql<Date>`now()`)
        .execute();
    },
    async delete(key) {
      await db.deleteFrom('rateLimitCounters').where('key', '=', storedRateLimitKey(key)).execute();
    },
    async prune(options = {}) {
      const graceMs = options.graceMs ?? 60_000;
      const batchSize = options.batchSize ?? 10_000;
      const result = await sql`
        DELETE FROM rate_limit_counters
        WHERE key IN (
          SELECT key FROM rate_limit_counters
          WHERE window_ends_at < now() - make_interval(secs => ${graceMs}::double precision / 1000)
          LIMIT ${batchSize}
        )`.execute(db);
      return Number(result.numAffectedRows ?? 0);
    },
  };
}
