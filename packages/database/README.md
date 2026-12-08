# @orven/database

PostgreSQL adapter (Kysely + node-postgres). Owner: **database-engineer**.

- `createDatabase({ connectionString })` – pooled Kysely instance with `CamelCasePlugin`.
- `migrateToLatest(db)`, `migrateDown(db)`, `migrationStatus(db)` – static migration registry (`src/migrations`), tracked in `orven_migrations`.
- `createPostgresRepositories(db)` – implementations of the gastronomy, user and role-assignment ports.
- `@orven/database/testing` – `createTestDatabase()` creates an isolated, migrated database on `ORVEN_TEST_DATABASE_URL` and drops it afterwards.

Tenant integrity is enforced in the schema with composite foreign keys that include `organization_id`.
Requires PostgreSQL 15+ (16 recommended).

Tests: `pnpm test` (unit) and `pnpm test:integration` (needs PostgreSQL).
Migrations are append-only: never edit a released migration, add a new one.
