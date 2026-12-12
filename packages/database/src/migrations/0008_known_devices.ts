import { sql, type Kysely } from 'kysely';

/**
 * Known devices (Phase 3, P3-09, SEC-05). A browser that signed in successfully
 * receives a random device token; only its SHA-256 hash is stored. Attempts that
 * present a valid token of the account are exempt from the account lockout, so
 * an attacker who fails repeatedly cannot lock the owner out of their own
 * browser, while every other client stays limited as before. A device is
 * revoked after repeated failures, on password change or reset, and on expiry.
 *
 * Additive: rolling back drops the table; every browser then signs in as an
 * unknown client again.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE known_devices (
      id            uuid PRIMARY KEY,
      user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      token_hash    text NOT NULL UNIQUE,
      failed_count  integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
      created_at    timestamptz NOT NULL DEFAULT now(),
      last_used_at  timestamptz NOT NULL DEFAULT now(),
      expires_at    timestamptz NOT NULL
    )`.execute(db);
  await sql`CREATE INDEX known_devices_user_idx ON known_devices (user_id, created_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS known_devices`.execute(db);
}
