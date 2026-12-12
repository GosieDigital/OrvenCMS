import { sql, type Kysely } from 'kysely';

/**
 * Dish publication model (ADR 0015, GAS-02, DB-03).
 *
 * - `dishes` becomes the working copy and gains `revision` (compare-and-set),
 *   `published_version` (latest snapshot) and `published_revision` (the
 *   working-copy revision that snapshot matches).
 * - `dish_versions` holds the immutable published snapshots; delivery reads
 *   only the latest one.
 * - Status `archived` is replaced by `unpublished`.
 *
 * Upgrade path for existing rows:
 * - `published` dishes get snapshot 1 with their current content, which is
 *   exactly what was being delivered, so delivery does not change.
 * - `archived` and `draft` dishes were not delivered. No snapshot of what they
 *   once showed exists, and none is invented: they become `draft`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE dishes DROP CONSTRAINT dishes_status_check`.execute(db);
  await sql`UPDATE dishes SET status = 'draft' WHERE status = 'archived'`.execute(db);
  await sql`
    ALTER TABLE dishes
      ADD COLUMN revision integer NOT NULL DEFAULT 1 CONSTRAINT dishes_revision_check
        CHECK (revision >= 1),
      ADD COLUMN published_version integer CONSTRAINT dishes_published_version_check
        CHECK (published_version >= 1),
      ADD COLUMN published_revision integer,
      ADD CONSTRAINT dishes_published_revision_check
        CHECK (published_revision >= 1 AND published_revision <= revision),
      ADD CONSTRAINT dishes_status_check
        CHECK (status IN ('draft', 'published', 'unpublished')),
      ADD CONSTRAINT dishes_tenant_key UNIQUE (organization_id, id)`.execute(db);

  await sql`
    CREATE TABLE dish_versions (
      organization_id  uuid NOT NULL,
      dish_id          uuid NOT NULL,
      version          integer NOT NULL CHECK (version >= 1),
      snapshot         jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
      published_by     uuid REFERENCES users (id) ON DELETE SET NULL,
      published_at     timestamptz NOT NULL,
      PRIMARY KEY (dish_id, version),
      CONSTRAINT dish_versions_dish_fkey FOREIGN KEY (organization_id, dish_id)
        REFERENCES dishes (organization_id, id) ON DELETE CASCADE
    )`.execute(db);

  await sql`
    INSERT INTO dish_versions (organization_id, dish_id, version, snapshot, published_at)
    SELECT organization_id, id, 1,
           jsonb_build_object(
             'brandId', brand_id,
             'name', name,
             'slug', slug,
             'description', description,
             'allergens', to_jsonb(allergens),
             'dietaryTags', to_jsonb(dietary_tags),
             'basePrice', CASE WHEN base_price_amount_minor IS NULL THEN NULL
               ELSE jsonb_build_object('amountMinor', base_price_amount_minor,
                                       'currency', base_price_currency) END),
           COALESCE(published_at, updated_at)
      FROM dishes
     WHERE status = 'published'`.execute(db);
  await sql`
    UPDATE dishes
       SET published_version = 1,
           published_revision = 1,
           published_at = COALESCE(published_at, updated_at)
     WHERE status = 'published'`.execute(db);
  // A draft has never been published; published and unpublished dishes have a snapshot.
  await sql`
    ALTER TABLE dishes ADD CONSTRAINT dishes_publication_check CHECK (
      (status = 'draft') = (published_version IS NULL)
      AND (published_version IS NULL) = (published_revision IS NULL))`.execute(db);
}

/**
 * Reverts to a single row per dish. The working copy is kept; snapshots are
 * dropped, and `unpublished` becomes `archived`. Unpublished edits to a
 * published dish become visible after a downgrade, so take a backup first.
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE dish_versions`.execute(db);
  await sql`
    ALTER TABLE dishes
      DROP CONSTRAINT dishes_publication_check,
      DROP CONSTRAINT dishes_published_revision_check,
      DROP CONSTRAINT dishes_status_check,
      DROP CONSTRAINT dishes_tenant_key,
      DROP COLUMN published_revision,
      DROP COLUMN published_version,
      DROP COLUMN revision`.execute(db);
  await sql`UPDATE dishes SET status = 'archived' WHERE status = 'unpublished'`.execute(db);
  await sql`
    ALTER TABLE dishes ADD CONSTRAINT dishes_status_check
      CHECK (status IN ('draft', 'published', 'archived'))`.execute(db);
}
