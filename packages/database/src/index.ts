export {
  createDatabase,
  createDatabaseModule,
  type DatabaseHandle,
  type DatabaseOptions,
  type OrvenKysely,
} from './connection.js';
export { translateDatabaseError } from './errors.js';
export {
  MigrationFailedError,
  migrateDown,
  migrateToLatest,
  migrationStatus,
  migrations,
} from './migrations/index.js';
export { createGastronomyRepositories } from './repositories/gastronomy.js';
export { createRoleAssignmentRepository, createUserRepository } from './repositories/identity.js';
export type { OrvenDatabase } from './schema.js';

import type { UserRepository } from '@orven/auth';
import type { GastronomyRepositories } from '@orven/gastronomy';
import type { RoleAssignmentRepository } from '@orven/permissions';
import type { OrvenKysely } from './connection.js';
import { createGastronomyRepositories } from './repositories/gastronomy.js';
import { createRoleAssignmentRepository, createUserRepository } from './repositories/identity.js';

export interface PostgresRepositories {
  gastronomy: GastronomyRepositories;
  users: UserRepository;
  roleAssignments: RoleAssignmentRepository;
}

/** Creates every PostgreSQL-backed repository for a Kysely instance. */
export function createPostgresRepositories(db: OrvenKysely): PostgresRepositories {
  return {
    gastronomy: createGastronomyRepositories(db),
    users: createUserRepository(db),
    roleAssignments: createRoleAssignmentRepository(db),
  };
}
