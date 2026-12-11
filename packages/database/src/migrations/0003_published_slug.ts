import { sql, type Kysely } from 'kysely';

/**
 * Public delivery must keep serving the published slug until a new revision
 * is published. Adds `published_slug` (the slug of the published snapshot)
 * and keeps published slugs unique per type, locale and scope.
 *
 * Backfill: before this migration, delivery looked published entries up by
 * their current (draft) slug. The backfill therefore copies `slug`, so every
 * public URL stays exactly what it was right before the upgrade. It cannot
 * conflict: draft slugs are already unique on the same columns
 * (`content_entries_slug_key`). The slug stored with the published version is
 * not used, because two entries may have published the same slug at different
 * times (an entry renamed after publishing, another one publishing the old
 * slug), which would violate the new unique index and abort the upgrade.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE content_entries
      ADD COLUMN published_slug text CHECK (published_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')`.execute(
    db,
  );
  await sql`
    UPDATE content_entries
       SET published_slug = slug
     WHERE published_data IS NOT NULL`.execute(db);
  await sql`
    CREATE UNIQUE INDEX content_entries_published_slug_key
      ON content_entries (organization_id, content_type, locale, brand_id, location_id, published_slug)
      NULLS NOT DISTINCT WHERE published_slug IS NOT NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS content_entries_published_slug_key`.execute(db);
  await sql`ALTER TABLE content_entries DROP COLUMN IF EXISTS published_slug`.execute(db);
}
