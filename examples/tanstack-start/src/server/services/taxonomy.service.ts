import { randomUUID } from 'node:crypto';
import type { TaxonomyInput } from '../../lib/domain';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

export type TaxonomyKind = 'category' | 'tag';

const storeFor = (ctx: ServiceContext, kind: TaxonomyKind) =>
  kind === 'category' ? ctx.repo.categories : ctx.repo.tags;

export function saveTerm(
  ctx: ServiceContext,
  kind: TaxonomyKind,
  input: TaxonomyInput,
): ServiceResult<{ id: string }> {
  const ws = ctx.workspace.id;
  const store = storeFor(ctx, kind);
  if (input.id && !store.get(ws, input.id))
    return fail('not_found', `This ${kind} no longer exists.`);
  if (store.slugTaken(ws, input.slug, input.id)) {
    return fail('validation', `Another ${kind} uses this slug.`, {
      slug: `Another ${kind} uses this slug.`,
    });
  }
  const now = ctx.now().toISOString();
  const id = input.id ?? `${kind === 'category' ? 'cat' : 'tag'}_${randomUUID()}`;
  ctx.repo.transaction(() => {
    const row = { name: input.name, slug: input.slug, description: input.description };
    if (input.id) store.update(ws, id, row);
    else store.insert(ws, { id, ...row, createdAt: now });
    ctx.repo.activity.record({
      workspaceId: ws,
      actorId: ctx.user.id,
      action: input.id ? 'updated' : 'created',
      subjectType: kind,
      subjectId: id,
      subjectLabel: input.name,
      createdAt: now,
    });
  });
  return { ok: true, id };
}

export function deleteTerm(
  ctx: ServiceContext,
  kind: TaxonomyKind,
  id: string,
): ServiceResult<object> {
  const store = storeFor(ctx, kind);
  const term = store.get(ctx.workspace.id, id);
  if (!term) return fail('not_found', `This ${kind} no longer exists.`);
  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    store.delete(ctx.workspace.id, id);
    ctx.repo.activity.record({
      workspaceId: ctx.workspace.id,
      actorId: ctx.user.id,
      action: 'deleted',
      subjectType: kind,
      subjectId: null,
      subjectLabel: term.name,
      detail: term.entryCount ? `Removed from ${term.entryCount} entries` : null,
      createdAt: now,
    });
  });
  return { ok: true };
}
