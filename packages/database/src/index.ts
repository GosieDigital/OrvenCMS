export {
  DATABASE_DEFAULTS,
  createDatabase,
  createDatabaseModule,
  isDatabaseUnavailableError,
  pingWithRetry,
  type DatabaseHandle,
  type DatabaseOptions,
  type DatabasePoolStats,
  type OrvenKysely,
  type StartupRetryOptions,
} from './connection.js';
export { translateDatabaseError } from './errors.js';
export {
  MigrationFailedError,
  migrateDown,
  migrateToLatest,
  migrationStatus,
  migrations,
} from './migrations/index.js';
export {
  SETUP_ADVISORY_LOCK_KEY,
  createAccountRepository,
  createSessionRepository,
} from './repositories/accounts.js';
export { createContentEntryRepository, createMediaRepository } from './repositories/content.js';
export { createGastronomyRepositories } from './repositories/gastronomy.js';
export { createPostgresRateLimitStore, storedRateLimitKey } from './repositories/rate-limit.js';
export {
  createPlatformGrantRepository,
  createRoleAssignmentRepository,
  createUserRepository,
} from './repositories/identity.js';
export type { OrvenDatabase } from './schema.js';

import type { AccountRepository, SessionRepository } from '@orven/accounts';
import type { UserRepository } from '@orven/auth';
import type { ContentEntryRepository, MediaRepository } from '@orven/content';
import type { GastronomyRepositories } from '@orven/gastronomy';
import type { PlatformGrantRepository, RoleAssignmentRepository } from '@orven/permissions';
import type { OrvenKysely } from './connection.js';
import { createAccountRepository, createSessionRepository } from './repositories/accounts.js';
import { createContentEntryRepository, createMediaRepository } from './repositories/content.js';
import { createGastronomyRepositories } from './repositories/gastronomy.js';
import {
  createPlatformGrantRepository,
  createRoleAssignmentRepository,
  createUserRepository,
} from './repositories/identity.js';

export interface PostgresRepositories {
  gastronomy: GastronomyRepositories;
  users: UserRepository;
  roleAssignments: RoleAssignmentRepository;
  platformGrants: PlatformGrantRepository;
  accounts: AccountRepository;
  sessions: SessionRepository;
  contentEntries: ContentEntryRepository;
  media: MediaRepository;
}

/** Creates every PostgreSQL-backed repository for a Kysely instance. */
export function createPostgresRepositories(db: OrvenKysely): PostgresRepositories {
  return {
    gastronomy: createGastronomyRepositories(db),
    users: createUserRepository(db),
    roleAssignments: createRoleAssignmentRepository(db),
    platformGrants: createPlatformGrantRepository(db),
    accounts: createAccountRepository(db),
    sessions: createSessionRepository(db),
    contentEntries: createContentEntryRepository(db),
    media: createMediaRepository(db),
  };
}
