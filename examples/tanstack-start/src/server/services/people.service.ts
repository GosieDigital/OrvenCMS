import { randomUUID } from 'node:crypto';
import type { UserRole } from '../../lib/domain';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

export function inviteUser(
  ctx: ServiceContext,
  input: { name: string; email: string; title: string; role: UserRole },
): ServiceResult<{ id: string }> {
  if (input.role === 'owner')
    return fail(
      'validation',
      'Invite as admin, editor or viewer. Ownership is transferred, not invited.',
    );
  if (ctx.repo.users.emailExists(input.email)) {
    return fail('validation', 'Someone with this email is already a member.', {
      email: 'Someone with this email is already a member.',
    });
  }
  const id = `usr_${randomUUID()}`;
  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    ctx.repo.users.insert({ id, ...input });
    ctx.repo.activity.record({
      workspaceId: ctx.workspace.id,
      actorId: ctx.user.id,
      action: 'invited',
      subjectType: 'user',
      subjectId: id,
      subjectLabel: input.name,
      detail: input.role,
      createdAt: now,
    });
  });
  return { ok: true, id };
}

export function changeUserRole(
  ctx: ServiceContext,
  id: string,
  role: UserRole,
): ServiceResult<object> {
  const users = ctx.repo.users.list();
  const target = users.find((u) => u.id === id);
  if (!target) return fail('not_found', 'This member no longer exists.');
  if (
    target.role === 'owner' &&
    role !== 'owner' &&
    users.filter((u) => u.role === 'owner').length === 1
  ) {
    return fail(
      'validation',
      'A workspace needs at least one owner. Make someone else an owner first.',
    );
  }
  ctx.repo.users.updateRole(id, role);
  ctx.repo.activity.record({
    workspaceId: ctx.workspace.id,
    actorId: ctx.user.id,
    action: 'updated',
    subjectType: 'user',
    subjectId: id,
    subjectLabel: target.name,
    detail: `Role changed to ${role}`,
    createdAt: ctx.now().toISOString(),
  });
  return { ok: true };
}
