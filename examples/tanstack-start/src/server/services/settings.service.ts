import { CONTENT_TYPES, type ContentType, type WorkspaceSettings } from '../../lib/domain';
import type { NotificationsData } from '../../lib/types';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

export function getWorkspaceSettings(ctx: ServiceContext): WorkspaceSettings {
  const ws = ctx.workspace.id;
  const type = ctx.repo.workspaces.getSetting<string>(ws, 'defaultContentType');
  return {
    name: ctx.workspace.name,
    description: ctx.workspace.description,
    defaultContentType: (CONTENT_TYPES as readonly string[]).includes(type ?? '')
      ? (type as ContentType)
      : 'article',
    defaultAuthorId: ctx.repo.workspaces.getSetting<string>(ws, 'defaultAuthorId'),
    previewBaseUrl: ctx.repo.workspaces.getSetting<string>(ws, 'previewBaseUrl') ?? '',
  };
}

export function updateWorkspaceSettings(
  ctx: ServiceContext,
  input: WorkspaceSettings,
): ServiceResult<object> {
  const ws = ctx.workspace.id;
  if (input.defaultAuthorId && !ctx.repo.authors.exists(input.defaultAuthorId)) {
    return fail('validation', 'Choose an existing author.', {
      defaultAuthorId: 'Choose an existing author.',
    });
  }
  ctx.repo.transaction(() => {
    ctx.repo.workspaces.update(ws, { name: input.name, description: input.description });
    ctx.repo.workspaces.setSetting(ws, 'defaultContentType', input.defaultContentType);
    ctx.repo.workspaces.setSetting(ws, 'defaultAuthorId', input.defaultAuthorId);
    ctx.repo.workspaces.setSetting(ws, 'previewBaseUrl', input.previewBaseUrl);
    ctx.repo.activity.record({
      workspaceId: ws,
      actorId: ctx.user.id,
      action: 'updated',
      subjectType: 'workspace',
      subjectId: ws,
      subjectLabel: input.name,
      detail: 'Workspace settings',
      createdAt: ctx.now().toISOString(),
    });
  });
  return { ok: true };
}

export function getNotifications(ctx: ServiceContext): NotificationsData {
  const ws = ctx.workspace.id;
  const readAt = ctx.repo.workspaces.getSetting<string>(ws, 'notificationsReadAt');
  return {
    items: ctx.repo.activity.recent(ws, 12, ctx.user.id),
    unreadCount: readAt ? ctx.repo.activity.countSince(ws, readAt, ctx.user.id) : 0,
    readAt,
  };
}

export function markNotificationsRead(ctx: ServiceContext): { readAt: string } {
  const readAt = ctx.now().toISOString();
  ctx.repo.workspaces.setSetting(ctx.workspace.id, 'notificationsReadAt', readAt);
  return { readAt };
}
