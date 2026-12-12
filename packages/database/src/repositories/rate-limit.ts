import { createHmac } from 'node:crypto';
import type { RateLimitStore } from '@orven/core';
import { sql } from 'kysely';
import type { OrvenKysely } from '../connection.js';

/**
 * Stored key: the class in clear text (for operators and monitoring) and an HMAC-SHA-256 of the
 * whole key under a server secret, so client IPs and user ids are not kept at rest.
 *
 * A plain hash would not do: there are only 2^32 IPv4 addresses and user ids are in the users
 * table, so anyone with a database dump could reverse it. Without the secret, the HMAC cannot be
 * recomputed from the dump alone. Someone holding both the dump and the secret can still test
 * candidate addresses: this is pseudonymisation, not anonymisation.
 */
export function storedRateLimitKey(key: string, keySecret: Uint8Array): string {
  const index = key.indexOf(':');
  const keyClass = index === -1 ? '' : key.slice(0, index).slice(0, 64);
  const digest = createHmac('sha256', keySecret).update(key).digest('base64url');
  return `${keyClass}:${digest}`;
}

export interface PostgresRateLimitStoreOptions {
  /** HMAC key for stored keys (at least 32 bytes). Derive it from a server secret. */
  keySecret: Uint8Array;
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
export function createPostgresRateLimitStore(
  db: OrvenKysely,
  options: PostgresRateLimitStoreOptions,
): RateLimitStore & {
  /**
   * Deletes windows that ended more than `graceMs` ago, in batches of `batchSize`, until a batch
   * comes back short or `maxBatches` ran. Returns how many rows it deleted.
   */
  prune(options?: { graceMs?: number; batchSize?: number; maxBatches?: number }): Promise<number>;
} {
  if (options.keySecret.byteLength < 32) {
    throw new RangeError('keySecret must be at least 32 bytes');
  }
  const keySecret = Uint8Array.from(options.keySecret);
  const storedKey = (key: string) => storedRateLimitKey(key, keySecret);
  return {
    async increment(key, windowMs) {
      if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
        throw new RangeError('windowMs must be a positive integer');
      }
      const stored = storedKey(key);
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
        .where('key', '=', storedKey(key))
        .where('hits', '>', 0)
        .where('windowEndsAt', '>', sql<Date>`now()`)
        .execute();
    },
    async delete(key) {
      await db.deleteFrom('rateLimitCounters').where('key', '=', storedKey(key)).execute();
    },
    async prune(pruneOptions = {}) {
      const graceMs = pruneOptions.graceMs ?? 60_000;
      const batchSize = pruneOptions.batchSize ?? 10_000;
      const maxBatches = pruneOptions.maxBatches ?? 20;
      let total = 0;
      for (let batch = 0; batch < maxBatches; batch++) {
        // The age condition is repeated on the outer DELETE: if an increment restarts an ended
        // window while this runs, PostgreSQL re-checks the locked row against it and keeps the
        // new window. Checking only in the subquery would delete it (and its fresh hits).
        const result = await sql`
          DELETE FROM rate_limit_counters
          WHERE key IN (
            SELECT key FROM rate_limit_counters
            WHERE window_ends_at < now() - make_interval(secs => ${graceMs}::double precision / 1000)
            LIMIT ${batchSize}
          )
          AND window_ends_at < now() - make_interval(secs => ${graceMs}::double precision / 1000)`.execute(
          db,
        );
        const deleted = Number(result.numAffectedRows ?? 0);
        total += deleted;
        if (deleted < batchSize) break;
      }
      return total;
    },
  };
}
