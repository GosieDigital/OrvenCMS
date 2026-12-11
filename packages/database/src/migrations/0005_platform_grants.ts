import { sql, type Kysely } from 'kysely';

/**
 * Platform-level grants (ADR 0014, SEC-01). Creating organizations and
 * provisioning existing accounts into organizations are platform operations:
 * they are no longer implied by being signed in or by any organization role.
 *
 * Upgrade path: the administrator who completed the setup wizard of an
 * existing installation keeps the ability to create organizations and to
 * provision memberships (source `migration`). Nobody else receives a grant;
 * operators add more with the `admin platform-grant` CLI.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE platform_grants (
      user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      permission  text NOT NULL CHECK (
        permission IN ('platform:create-organization', 'platform:provision-membership')),
      granted_by  uuid REFERENCES users (id) ON DELETE SET NULL,
      source      text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 64),
      granted_at  timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, permission)
    )`.execute(db);
  await sql`
    INSERT INTO platform_grants (user_id, permission, source)
    SELECT installation.completed_by, permission.name, 'migration'
      FROM installation
      CROSS JOIN (VALUES ('platform:create-organization'), ('platform:provision-membership'))
        AS permission (name)
     WHERE installation.completed_by IS NOT NULL
    ON CONFLICT DO NOTHING`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS platform_grants`.execute(db);
}
