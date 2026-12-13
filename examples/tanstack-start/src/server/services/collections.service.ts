import { randomUUID } from 'node:crypto';
import type { CollectionInput } from '../../lib/domain';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

export function saveCollection(
  ctx: ServiceContext,
  input: CollectionInput,
): ServiceResult<{ id: string }> {
  const ws = ctx.workspace.id;
  if (input.id && !ctx.repo.collections.get(ws, input.id))
    return fail('not_found', 'This collection no longer exists.');
  if (ctx.repo.collections.slugTaken(ws, input.slug, input.id)) {
    return fail('validation', 'Another collection uses this slug.', {
      slug: 'Another collection uses this slug.',
    });
  }
  const now = ctx.now().toISOString();
  const id = input.id ?? `col_${randomUUID()}`;
  ctx.repo.transaction(() => {
    const row = { name: input.name, slug: input.slug, description: input.description, now };
    if (input.id) ctx.repo.collections.update(ws, id, row);
    else ctx.repo.collections.insert(ws, { id, ...row });
    ctx.repo.activity.record({
      workspaceId: ws,
      actorId: ctx.user.id,
      action: input.id ? 'updated' : 'created',
      subjectType: 'collection',
      subjectId: id,
      subjectLabel: input.name,
      createdAt: now,
    });
  });
  return { ok: true, id };
}

export function deleteCollection(ctx: ServiceContext, id: string): ServiceResult<object> {
  const collection = ctx.repo.collections.get(ctx.workspace.id, id);
  if (!collection) return fail('not_found', 'This collection no longer exists.');
  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    ctx.repo.collections.delete(ctx.workspace.id, id);
    ctx.repo.activity.record({
      workspaceId: ctx.workspace.id,
      actorId: ctx.user.id,
      action: 'deleted',
      subjectType: 'collection',
      subjectId: null,
      subjectLabel: collection.name,
      createdAt: now,
    });
  });
  return { ok: true };
}

export function setCollectionEntries(
  ctx: ServiceContext,
  id: string,
  entryIds: string[],
): ServiceResult<object> {
  const ws = ctx.workspace.id;
  const collection = ctx.repo.collections.get(ws, id);
  if (!collection) return fail('not_found', 'This collection no longer exists.');
  const unique = [...new Set(entryIds)];
  const found = new Set(ctx.repo.content.getMany(ws, unique).map((e) => e.id));
  if (unique.some((entryId) => !found.has(entryId))) {
    return fail('validation', 'Some entries are not in this workspace.');
  }
  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    ctx.repo.collections.setEntries(ws, id, unique, now);
    ctx.repo.activity.record({
      workspaceId: ws,
      actorId: ctx.user.id,
      action: 'updated',
      subjectType: 'collection',
      subjectId: id,
      subjectLabel: collection.name,
      detail: `${unique.length} entries`,
      createdAt: now,
    });
  });
  return { ok: true };
}
