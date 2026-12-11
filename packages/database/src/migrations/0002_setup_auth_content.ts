import { sql, type Kysely } from 'kysely';

/**
 * Phase 2 schema: hierarchical roles, installation state, local accounts and
 * sessions, the dynamic content engine and media assets.
 *
 * Multi-tenancy is enforced by the application (tenant context + scoped
 * repositories). The schema backs it up with relational integrity: every
 * tenant-owned row carries `organization_id`, and children reference parents
 * through composite keys so cross-tenant relationships cannot be stored.
 * PostgreSQL row-level security is intentionally not used (ADR 0009).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- Roles: add "manager" (brand and location managers) -----------------
  await sql`ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS role_assignments_role_check`.execute(
    db,
  );
  await sql`
    ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_role_check
      CHECK (role IN ('owner', 'admin', 'manager', 'editor', 'viewer'))`.execute(db);
  await sql`CREATE INDEX role_assignments_organization_idx ON role_assignments (organization_id)`.execute(
    db,
  );

  // --- Installation state: a single row, written once by the setup wizard --
  await sql`
    CREATE TABLE installation (
      id               boolean PRIMARY KEY DEFAULT true CHECK (id),
      deployment_mode  text NOT NULL CHECK (deployment_mode IN ('self-hosted', 'cloud')),
      settings         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
      completed_by     uuid REFERENCES users (id) ON DELETE SET NULL,
      completed_at     timestamptz NOT NULL DEFAULT now()
    )`.execute(db);

  // --- Local (password) accounts for self-hosted installations ------------
  await sql`
    CREATE TABLE local_accounts (
      user_id              uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      email                text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
      password_hash        text NOT NULL,
      password_changed_at  timestamptz NOT NULL DEFAULT now(),
      failed_login_count   integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
      locked_until         timestamptz,
      created_at           timestamptz NOT NULL DEFAULT now(),
      updated_at           timestamptz NOT NULL DEFAULT now()
    )`.execute(db);
  await sql`CREATE UNIQUE INDEX local_accounts_email_key ON local_accounts (lower(email))`.execute(
    db,
  );
  await sql`CREATE INDEX users_email_idx ON users (lower(email))`.execute(db);

  // --- Server-side sessions (cookie holds a random token; only its hash is stored)
  await sql`
    CREATE TABLE sessions (
      id               uuid PRIMARY KEY,
      user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      token_hash       text NOT NULL,
      csrf_token       text NOT NULL,
      created_at       timestamptz NOT NULL DEFAULT now(),
      last_seen_at     timestamptz NOT NULL DEFAULT now(),
      idle_expires_at  timestamptz NOT NULL,
      expires_at       timestamptz NOT NULL,
      user_agent       text,
      CONSTRAINT sessions_token_hash_key UNIQUE (token_hash)
    )`.execute(db);
  await sql`CREATE INDEX sessions_user_idx ON sessions (user_id)`.execute(db);
  await sql`CREATE INDEX sessions_expires_idx ON sessions (expires_at)`.execute(db);

  // --- Content entries: typed JSON documents validated by the schema registry
  await sql`
    CREATE TABLE content_entries (
      id                  uuid PRIMARY KEY,
      organization_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      brand_id            uuid,
      location_id         uuid,
      content_type        text NOT NULL CHECK (content_type ~ '^[a-z][a-zA-Z0-9]{0,63}$'),
      document_id         uuid NOT NULL,
      locale              text NOT NULL CHECK (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
      template            text,
      title               text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
      slug                text CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
      data                jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
      schema_version      integer NOT NULL CHECK (schema_version >= 1),
      revision            integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
      status              text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
      published_data      jsonb CHECK (published_data IS NULL OR jsonb_typeof(published_data) = 'object'),
      published_title     text,
      published_template  text,
      published_revision  integer,
      published_at        timestamptz,
      created_by          uuid REFERENCES users (id) ON DELETE SET NULL,
      updated_by          uuid REFERENCES users (id) ON DELETE SET NULL,
      created_at          timestamptz NOT NULL DEFAULT now(),
      updated_at          timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT content_entries_scope_check CHECK (location_id IS NULL OR brand_id IS NOT NULL),
      CONSTRAINT content_entries_published_check
        CHECK (status <> 'published' OR published_data IS NOT NULL),
      CONSTRAINT content_entries_brand_fkey FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, id) ON DELETE CASCADE,
      CONSTRAINT content_entries_location_fkey FOREIGN KEY (organization_id, brand_id, location_id)
        REFERENCES locations (organization_id, brand_id, id) ON DELETE CASCADE,
      CONSTRAINT content_entries_tenant_key UNIQUE (organization_id, id),
      CONSTRAINT content_entries_document_locale_key UNIQUE (organization_id, document_id, locale)
    )`.execute(db);
  // Collection entries: slugs are unique per type, locale and scope.
  await sql`
    CREATE UNIQUE INDEX content_entries_slug_key
      ON content_entries (organization_id, content_type, locale, brand_id, location_id, slug)
      NULLS NOT DISTINCT WHERE slug IS NOT NULL`.execute(db);
  // Single types (slug IS NULL): at most one entry per type, locale and scope.
  await sql`
    CREATE UNIQUE INDEX content_entries_single_key
      ON content_entries (organization_id, content_type, locale, brand_id, location_id)
      NULLS NOT DISTINCT WHERE slug IS NULL`.execute(db);
  await sql`CREATE INDEX content_entries_list_idx ON content_entries (organization_id, content_type, id)`.execute(
    db,
  );

  // --- Published revisions (history) -------------------------------------
  await sql`
    CREATE TABLE content_entry_versions (
      id               uuid PRIMARY KEY,
      organization_id  uuid NOT NULL,
      entry_id         uuid NOT NULL,
      revision         integer NOT NULL,
      schema_version   integer NOT NULL,
      template         text,
      title            text NOT NULL,
      slug             text,
      data             jsonb NOT NULL,
      published_by     uuid REFERENCES users (id) ON DELETE SET NULL,
      published_at     timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT content_entry_versions_entry_fkey FOREIGN KEY (organization_id, entry_id)
        REFERENCES content_entries (organization_id, id) ON DELETE CASCADE,
      CONSTRAINT content_entry_versions_revision_key UNIQUE (entry_id, revision)
    )`.execute(db);

  // --- Media assets: relational metadata, binary data in a storage adapter --
  await sql`
    CREATE TABLE media_assets (
      id               uuid PRIMARY KEY,
      organization_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      storage_key      text NOT NULL,
      file_name        text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
      content_type     text NOT NULL,
      size_bytes       integer NOT NULL CHECK (size_bytes >= 0),
      alt              text,
      created_by       uuid REFERENCES users (id) ON DELETE SET NULL,
      created_at       timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT media_assets_storage_key_key UNIQUE (storage_key),
      CONSTRAINT media_assets_tenant_key UNIQUE (organization_id, id)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'media_assets',
    'content_entry_versions',
    'content_entries',
    'sessions',
    'local_accounts',
    'installation',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)}`.execute(db);
  }
  await sql`DROP INDEX IF EXISTS users_email_idx`.execute(db);
  await sql`DROP INDEX IF EXISTS role_assignments_organization_idx`.execute(db);
  await sql`DELETE FROM role_assignments WHERE role = 'manager'`.execute(db);
  await sql`ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS role_assignments_role_check`.execute(
    db,
  );
  await sql`
    ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_role_check
      CHECK (role IN ('owner', 'admin', 'editor', 'viewer'))`.execute(db);
}
