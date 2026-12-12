import { createServerFn } from '@tanstack/react-start';
import { getCookie, setCookie } from '@tanstack/react-start/server';
import { z } from 'zod';
import type { OrganizationDto } from '@orven/sdk';
import {
  SIDEBAR_COOKIE,
  WORKSPACE_COOKIE,
  createServiceContext,
  getInfrastructure,
} from '../context.server';
import { getShowcaseMode } from '../config.server';
import {
  NoOrganizationError,
  getConnectedConfig,
  getRequestOrvenClient,
  resolveOrvenContext,
} from '../orven/client.server';
import { rethrowSafe } from '../orven/errors';
import { endSessionIfSignedOut } from '../orven/guard.server';
import { writeOrganizationPreference } from '../orven/session.server';
import { USER_ROLES } from '../../lib/domain';
import type { UserRole } from '../../lib/domain';
import type { LookupData, ShellData, Workspace } from '../../lib/types';

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
} as const;

const toWorkspace = (organization: OrganizationDto): Workspace => ({
  id: organization.id,
  slug: organization.slug,
  name: organization.name,
  description: `OrvenCMS organization · ${organization.defaultLocale} · ${organization.defaultCurrency}`,
});

/** The highest of the user's roles, for display only. Authorization stays on the server. */
function displayRole(roles: string[]): UserRole {
  return USER_ROLES.find((role) => roles.includes(role)) ?? 'viewer';
}

async function connectedShell(): Promise<ShellData> {
  const config = getConnectedConfig();
  try {
    const ctx = await resolveOrvenContext();
    const [session, access] = await Promise.all([
      ctx.client.auth.session(),
      ctx.client.access(ctx.organization.id),
    ]);
    return {
      mode: 'connected',
      workspace: toWorkspace(ctx.organization),
      workspaces: ctx.organizations.map(toWorkspace),
      user: {
        id: session.user.id,
        name: session.user.displayName ?? session.user.email ?? 'OrvenCMS user',
        email: session.user.email ?? '',
        title: access.roles.join(', ') || 'no role',
        role: displayRole(access.roles),
      },
      sidebarOpen: getCookie(SIDEBAR_COOKIE) !== 'false',
      connection: {
        apiHost: new URL(config.apiUrl).host,
        locale: ctx.locale,
        roles: access.roles,
        permissions: access.permissions,
      },
    };
  } catch (error) {
    endSessionIfSignedOut(error);
    if (error instanceof NoOrganizationError) throw error;
    return rethrowSafe(error);
  }
}

export const getShell = createServerFn({ method: 'GET' }).handler(async (): Promise<ShellData> => {
  if (getShowcaseMode() === 'connected') return connectedShell();
  const ctx = createServiceContext();
  return {
    mode: 'demo',
    workspace: ctx.workspace,
    workspaces: ctx.repo.workspaces.list(),
    user: ctx.user,
    sidebarOpen: getCookie(SIDEBAR_COOKIE) !== 'false',
    connection: null,
  };
});

export const switchWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ workspaceId: z.string().min(1).max(64) }))
  .handler(async ({ data }): Promise<Workspace> => {
    if (getShowcaseMode() === 'connected') {
      const id = z.uuid().safeParse(data.workspaceId);
      if (!id.success) throw new Error('That organization does not exist.');
      // Only organizations the signed-in user is a member of are accepted: OrvenCMS answers 404
      // for every other id, whether it exists or not.
      let organization: OrganizationDto;
      try {
        organization = await getRequestOrvenClient().organizations.get(id.data);
      } catch (error) {
        endSessionIfSignedOut(error);
        throw new Error('That organization does not exist or you are not a member.');
      }
      writeOrganizationPreference(getConnectedConfig(), organization.id);
      return toWorkspace(organization);
    }
    const { repo } = getInfrastructure();
    const workspace = repo.workspaces.get(data.workspaceId);
    if (!workspace) throw new Error('That workspace does not exist.');
    setCookie(WORKSPACE_COOKIE, workspace.id, COOKIE_OPTIONS);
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
