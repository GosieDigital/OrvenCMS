import { createServerFn } from '@tanstack/react-start';
import { getCookie, setCookie } from '@tanstack/react-start/server';
import { z } from 'zod';
import {
  SIDEBAR_COOKIE,
  WORKSPACE_COOKIE,
  createServiceContext,
  getInfrastructure,
} from '../context.server';
import type { LookupData, ShellData } from '../../lib/types';

export const getShell = createServerFn({ method: 'GET' }).handler((): ShellData => {
  const ctx = createServiceContext();
  return {
    workspace: ctx.workspace,
    workspaces: ctx.repo.workspaces.list(),
    user: ctx.user,
    sidebarOpen: getCookie(SIDEBAR_COOKIE) !== 'false',
  };
});

export const switchWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ workspaceId: z.string().min(1) }))
  .handler(({ data }) => {
    const { repo } = getInfrastructure();
    const workspace = repo.workspaces.get(data.workspaceId);
    if (!workspace) throw new Error('That workspace does not exist.');
    setCookie(WORKSPACE_COOKIE, workspace.id, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
    return workspace;
  });

export const getLookups = createServerFn({ method: 'GET' }).handler((): LookupData => {
  const ctx = createServiceContext();
  return {
    authors: ctx.repo.authors.list(ctx.workspace.id).map(({ id, name }) => ({ id, name })),
    categories: ctx.repo.categories.list(ctx.workspace.id).map(({ id, name }) => ({ id, name })),
    tags: ctx.repo.tags.list(ctx.workspace.id).map(({ id, name }) => ({ id, name })),
  };
});
