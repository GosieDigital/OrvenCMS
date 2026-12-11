import { sql, type Kysely } from 'kysely';

/**
 * Media assets can belong to the organization, a brand or a location of a
 * brand (like content entries), so `media:read` / `media:write` are checked at
 * the asset's scope. Existing assets stay organization-wide (both ids null).
 * Composite foreign keys keep the brand and location inside the asset's
 * organization.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE media_assets
      ADD COLUMN brand_id uuid,
      ADD COLUMN location_id uuid,
      ADD CONSTRAINT media_assets_scope_check CHECK (location_id IS NULL OR brand_id IS NOT NULL),
      ADD CONSTRAINT media_assets_brand_fkey FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, id) ON DELETE CASCADE,
      ADD CONSTRAINT media_assets_location_fkey FOREIGN KEY (organization_id, brand_id, location_id)
        REFERENCES locations (organization_id, brand_id, id) ON DELETE CASCADE`.execute(db);
  await sql`
    CREATE INDEX media_assets_scope_idx
      ON media_assets (organization_id, brand_id, location_id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS media_assets_scope_idx`.execute(db);
  await sql`
    ALTER TABLE media_assets
      DROP CONSTRAINT IF EXISTS media_assets_location_fkey,
      DROP CONSTRAINT IF EXISTS media_assets_brand_fkey,
      DROP CONSTRAINT IF EXISTS media_assets_scope_check,
      DROP COLUMN IF EXISTS location_id,
      DROP COLUMN IF EXISTS brand_id`.execute(db);
}
