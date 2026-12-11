import { sql, type Kysely } from 'kysely';

/**
 * Lifecycle of organizations, brands and locations (GAS-01, ADR 0017).
 *
 * - `revision` on all three for compare-and-set updates (as dishes, DB-03).
 * - `archived_at` on brands and locations: archiving is the reversible
 *   replacement for deletion. Nothing is deleted, so no content, history,
 *   media row or role assignment is cascaded away (DB-06 stays latent).
 *
 * Existing rows start at revision 1 and are not archived.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE organizations
      ADD COLUMN revision integer NOT NULL DEFAULT 1 CONSTRAINT organizations_revision_check
        CHECK (revision >= 1)`.execute(db);
  await sql`
    ALTER TABLE brands
      ADD COLUMN revision integer NOT NULL DEFAULT 1 CONSTRAINT brands_revision_check
        CHECK (revision >= 1),
      ADD COLUMN archived_at timestamptz`.execute(db);
  await sql`
    ALTER TABLE locations
      ADD COLUMN revision integer NOT NULL DEFAULT 1 CONSTRAINT locations_revision_check
        CHECK (revision >= 1),
      ADD COLUMN archived_at timestamptz`.execute(db);
}

/** Drops the columns again. Archived brands and locations become active. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE locations DROP COLUMN archived_at, DROP COLUMN revision`.execute(db);
  await sql`ALTER TABLE brands DROP COLUMN archived_at, DROP COLUMN revision`.execute(db);
  await sql`ALTER TABLE organizations DROP COLUMN revision`.execute(db);
}
