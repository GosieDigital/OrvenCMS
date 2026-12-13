import { sql, type Kysely } from 'kysely';

/**
 * Shared rate-limit counters (D10, ADR 0019). One row per key and fixed
 * window, so every server instance sees the same login, setup and
 * password-change budgets, and a restart does not reset them. Keys are stored
 * as `<class>:<HMAC-SHA-256>`: client IPs and user ids are not kept in clear text.
 *
 * Logged (not UNLOGGED) on purpose: an unlogged table is emptied after a crash
 * and not replicated, which would hand out fresh budgets after a failover.
 *
 * Additive: rolling back drops the table; the server then needs the previous
 * release (in-memory counters).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE rate_limit_counters (
      key             text PRIMARY KEY CHECK (char_length(key) <= 200),
      hits            integer NOT NULL CHECK (hits >= 0),
      window_ends_at  timestamptz NOT NULL
    )`.execute(db);
  await sql`CREATE INDEX rate_limit_counters_expiry_idx ON rate_limit_counters (window_ends_at)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS rate_limit_counters`.execute(db);
}
