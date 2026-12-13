import { getCookie } from '@tanstack/react-start/server';
import { getDatabase, resolveStorageRoot } from './db/client.server';
import type { CmsRepository } from './repositories/cms-repository';
import { createSqliteCmsRepository } from './repositories/sqlite-cms-repository.server';
import { createLocalDiskStorage, type MediaStorage } from './storage/storage.server';
import type { CurrentUser, Workspace } from '../lib/types';
import { assertDemoMode } from './config.server';

export const WORKSPACE_COOKIE = 'orven_workspace';
export const SIDEBAR_COOKIE = 'sidebar_state';

/** The local demo has no sign-in; every request acts as this seeded owner account. */
export const LOCAL_USER_ID = 'usr_local';

export interface ServiceContext {
  repo: CmsRepository;
  storage: MediaStorage;
  workspace: Workspace;
  user: CurrentUser;
  now: () => Date;
}

let infrastructure: { repo: CmsRepository; storage: MediaStorage } | null = null;

/**
 * Repository and storage adapters. The SQLite connection itself is a process-wide singleton
 * (see getDatabase); the adapters are cheap, so they live in module scope and a dev-server hot
 * reload of this module picks up new repository code.
 */
export function getInfrastructure() {
  assertDemoMode();
  if (!infrastructure) {
    const { db } = getDatabase();
    infrastructure = {
      repo: createSqliteCmsRepository(db),
      storage: createLocalDiskStorage(resolveStorageRoot()),
    };
  }
  return infrastructure;
}

export function resolveWorkspace(repo: CmsRepository, requestedId: string | undefined): Workspace {
  const workspaces = repo.workspaces.list();
  const workspace = workspaces.find((w) => w.id === requestedId) ?? workspaces[0];
  if (!workspace) throw new Error('No workspace exists. Run `pnpm db:seed`.');
  return workspace;
}

/**
 * Builds the context for one server-function call. The workspace comes from an HTTP-only cookie
 * and is re-validated against the database on every request: the client never passes a
 * workspace id to a data function.
 */
export function createServiceContext(): ServiceContext {
  assertDemoMode();
  const { repo, storage } = getInfrastructure();
  const workspace = resolveWorkspace(repo, getCookie(WORKSPACE_COOKIE));
  const user = repo.users.get(LOCAL_USER_ID);
  if (!user) throw new Error('The local demo user is missing. Run `pnpm db:reset`.');
  return { repo, storage, workspace, user, now: () => new Date() };
}
