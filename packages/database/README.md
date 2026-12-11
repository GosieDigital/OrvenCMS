# @orven/database

PostgreSQL adapter (Kysely + node-postgres). Owner: **database-engineer**.

- `createDatabase({ connectionString })` – pooled Kysely instance with `CamelCasePlugin` (column names only; keys inside JSONB values are returned unchanged).
- `migrateToLatest(db)`, `migrateDown(db)`, `migrationStatus(db)` – static migration registry (`src/migrations`), tracked in `orven_migrations`.
- `createPostgresRepositories(db)` – implementations of the gastronomy, user, role-assignment, account, session, content-entry and media ports. The individual factories are exported too (`createAccountRepository`, `createSessionRepository`, `createContentEntryRepository`, `createMediaRepository`, …).
  - Role revocation locks the organization's owner rows (`FOR UPDATE`) and refuses to remove the last organization-level owner.
  - `completeSetup` runs in one transaction under `pg_advisory_xact_lock(SETUP_ADVISORY_LOCK_KEY)` and is backed by the singleton `installation` row.
  - Content entries use optimistic concurrency (`WHERE revision = expected`); publishing writes the entry and its version in one transaction.
- `@orven/database/testing` – `createTestDatabase()` creates an isolated, migrated database on `ORVEN_TEST_DATABASE_URL` and drops it afterwards.

Tenant integrity is enforced in the schema with composite foreign keys that include `organization_id`.
Requires PostgreSQL 15+ (16 recommended).

Tests: `pnpm test` (unit) and `pnpm test:integration` (needs PostgreSQL).
Migrations are append-only: never edit a released migration, add a new one.

## Migration sequence

| Migration                 | Adds                                                                                                                           | Upgrade notes                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0001_initial`            | Users, organizations, brands, locations, dishes, role assignments (released in 0.0.1)                                          | –                                                                                                                                                                        |
| `0002_setup_auth_content` | `manager` role, installation state, local accounts, sessions, content entries and versions, media assets                       | Existing data is untouched. An upgraded database has no `installation` row, so the setup wizard (or the recovery CLI) is needed to create the first local administrator. |
| `0003_published_slug`     | `content_entries.published_slug` and a unique index on published slugs per type, locale and scope                              | Backfilled from the current `slug`, which is what delivery used before, so public URLs do not change during the upgrade and the unique index cannot conflict.            |
| `0004_media_scope`        | `media_assets.brand_id` / `location_id`, scope check, composite foreign keys to brands and locations, `media_assets_scope_idx` | Existing assets stay organization-wide (both null). Deleting a brand or location cascades to its media rows; the stored files are not deleted (see the roadmap).         |

`src/migrations.integration.test.ts` tests the upgrade from a Phase 1 database (`0001` with
data) and from a `0002` database with published content (including an entry renamed after
publishing and another entry that took over its old slug), plus rollback of `0004` and `0003`
with data.

Rollback (`migrateDown`) is for development and failed deployments, not for downgrading a
production database with data:

- `0004` down drops the media scope: scoped assets become organization-wide, which makes them
  invisible to brand and location roles but visible to organization roles.
- `0003` down drops `published_slug`; the code of an older release looks entries up by `slug`
  again.
- `0002` down drops accounts, sessions, content and media metadata (data loss). Media files stay
  in storage.

On PostgreSQL the Kysely migrator runs all pending migrations of one run in a single transaction
under a migration lock: if any of them fails, the whole run is rolled back and the database stays
at the version it had before the run.
