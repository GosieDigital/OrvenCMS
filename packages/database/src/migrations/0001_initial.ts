import { sql, type Kysely } from 'kysely';

/**
 * Initial schema: users, tenant hierarchy, dishes and role assignments.
 *
 * Tenant integrity is enforced by the database itself: child records reference
 * their parent through composite keys that include `organization_id`, so a
 * row can never point at a brand or location of another organization.
 * Requires PostgreSQL 15+ (UNIQUE NULLS NOT DISTINCT).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE users (
      id            uuid PRIMARY KEY,
      issuer        text NOT NULL,
      subject       text NOT NULL,
      email         text,
      display_name  text,
      created_at    timestamptz NOT NULL DEFAULT now(),
      updated_at    timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT users_identity_key UNIQUE (issuer, subject)
    )`.execute(db);

  await sql`
    CREATE TABLE organizations (
      id                uuid PRIMARY KEY,
      name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
      slug              text NOT NULL,
      default_locale    text NOT NULL,
      default_currency  char(3) NOT NULL,
      created_at        timestamptz NOT NULL DEFAULT now(),
      updated_at        timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT organizations_slug_key UNIQUE (slug)
    )`.execute(db);

  await sql`
    CREATE TABLE brands (
      id               uuid PRIMARY KEY,
      organization_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
      slug             text NOT NULL,
      description      text,
      created_at       timestamptz NOT NULL DEFAULT now(),
      updated_at       timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT brands_organization_slug_key UNIQUE (organization_id, slug),
      CONSTRAINT brands_organization_id_key UNIQUE (organization_id, id)
    )`.execute(db);

  await sql`
    CREATE TABLE locations (
      id               uuid PRIMARY KEY,
      organization_id  uuid NOT NULL,
      brand_id         uuid NOT NULL,
      name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
      slug             text NOT NULL,
      time_zone        text NOT NULL,
      address          jsonb NOT NULL,
      opening_hours    jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at       timestamptz NOT NULL DEFAULT now(),
      updated_at       timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT locations_brand_fkey FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, id) ON DELETE CASCADE,
      CONSTRAINT locations_brand_slug_key UNIQUE (brand_id, slug),
      CONSTRAINT locations_scope_key UNIQUE (organization_id, brand_id, id)
    )`.execute(db);
  await sql`CREATE INDEX locations_organization_idx ON locations (organization_id, id)`.execute(db);

  await sql`
    CREATE TABLE dishes (
      id                       uuid PRIMARY KEY,
      organization_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      brand_id                 uuid,
      name                     text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
      slug                     text NOT NULL,
      description              text,
      allergens                text[] NOT NULL DEFAULT '{}',
      dietary_tags             text[] NOT NULL DEFAULT '{}',
      base_price_amount_minor  integer CHECK (base_price_amount_minor >= 0),
      base_price_currency      char(3),
      status                   text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
      published_at             timestamptz,
      created_at               timestamptz NOT NULL DEFAULT now(),
      updated_at               timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT dishes_brand_fkey FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, id) ON DELETE RESTRICT,
      CONSTRAINT dishes_organization_slug_key UNIQUE (organization_id, slug),
      CONSTRAINT dishes_price_check
        CHECK ((base_price_amount_minor IS NULL) = (base_price_currency IS NULL))
    )`.execute(db);
  await sql`CREATE INDEX dishes_organization_brand_idx ON dishes (organization_id, brand_id, id)`.execute(
    db,
  );

  await sql`
    CREATE TABLE role_assignments (
      id               uuid PRIMARY KEY,
      user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      role             text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
      organization_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      brand_id         uuid,
      location_id      uuid,
      created_at       timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT role_assignments_scope_check CHECK (location_id IS NULL OR brand_id IS NOT NULL),
      CONSTRAINT role_assignments_brand_fkey FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, id) ON DELETE CASCADE,
      CONSTRAINT role_assignments_location_fkey FOREIGN KEY (organization_id, brand_id, location_id)
        REFERENCES locations (organization_id, brand_id, id) ON DELETE CASCADE,
      CONSTRAINT role_assignments_unique_key
        UNIQUE NULLS NOT DISTINCT (user_id, role, organization_id, brand_id, location_id)
    )`.execute(db);
  await sql`CREATE INDEX role_assignments_user_idx ON role_assignments (user_id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'role_assignments',
    'dishes',
    'locations',
    'brands',
    'organizations',
    'users',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)}`.execute(db);
  }
}
