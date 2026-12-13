import { randomUUID } from 'node:crypto';
import {
  DEFAULT_CONTENT_SORT,
  DEFAULT_PAGE_SIZE,
  countWords,
  type ActivityAction,
  type BulkAction,
  type ContentListSearch,
  type ContentStatus,
  type SaveContentInput,
} from '../../lib/domain';
import type { ContentDetail, ContentListQuery, ContentListResult } from '../../lib/types';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

export function toListQuery(search: ContentListSearch): ContentListQuery {
  return {
    q: search.q || undefined,
    statuses: search.status,
    types: search.type,
    authorId: search.author,
    categoryId: search.category,
    tagId: search.tag,
    updatedFrom: search.from,
    updatedTo: search.to,
    sort: search.sort ?? DEFAULT_CONTENT_SORT.sort,
    dir: search.dir ?? DEFAULT_CONTENT_SORT.dir,
    page: search.page ?? 1,
    pageSize: search.size ?? DEFAULT_PAGE_SIZE,
  };
}

/**
 * Scheduled entries become published once their time has passed. There is no background worker
 * in the demo, so this runs before every read that could show them ("lazy promotion"); the
 * activity log records the change with the time it was due.
 */
export function promoteDueScheduled(ctx: ServiceContext): number {
  const nowIso = ctx.now().toISOString();
  const due = ctx.repo.content.dueScheduled(ctx.workspace.id, nowIso);
  if (due.length === 0) return 0;
  ctx.repo.transaction(() => {
    for (const entry of due) {
      const at = entry.scheduledFor ?? nowIso;
      ctx.repo.content.setStatus(ctx.workspace.id, [entry.id], {
        status: 'published',
        publishedAt: at,
        scheduledFor: null,
        updatedAt: nowIso,
      });
      ctx.repo.activity.record({
        workspaceId: ctx.workspace.id,
        actorId: null,
        action: 'published',
        subjectType: 'content',
        subjectId: entry.id,
        subjectLabel: entry.title,
        detail: 'Published on schedule',
        createdAt: at,
      });
    }
  });
  return due.length;
}

export function listContent(ctx: ServiceContext, search: ContentListSearch): ContentListResult {
  promoteDueScheduled(ctx);
  return ctx.repo.content.list(ctx.workspace.id, toListQuery(search));
}

export function getContent(ctx: ServiceContext, id: string): ContentDetail | null {
  promoteDueScheduled(ctx);
  return ctx.repo.content.get(ctx.workspace.id, id);
}

export function isSlugAvailable(ctx: ServiceContext, slug: string, excludeId?: string): boolean {
  return !ctx.repo.content.slugTaken(ctx.workspace.id, slug, excludeId);
}

const INTENT_ACTIVITY: Record<SaveContentInput['intent'], ActivityAction> = {
  save: 'updated',
  submit: 'submitted',
  publish: 'published',
  unpublish: 'unpublished',
  schedule: 'scheduled',
};

function nextStatus(
  intent: SaveContentInput['intent'],
  current: ContentStatus | null,
): ContentStatus {
  switch (intent) {
    case 'publish':
      return 'published';
    case 'unpublish':
      return 'draft';
    case 'schedule':
      return 'scheduled';
    case 'submit':
      return 'in_review';
    case 'save':
      return current ?? 'draft';
  }
}

export function saveContent(
  ctx: ServiceContext,
  input: SaveContentInput,
): ServiceResult<{ entry: ContentDetail; created: boolean }> {
  const ws = ctx.workspace.id;
  const { draft } = input;
  const existing = input.id ? ctx.repo.content.get(ws, input.id) : null;
  if (input.id && !existing)
    return fail('not_found', 'This entry no longer exists in this workspace.');
  if (existing && input.expectedUpdatedAt && existing.updatedAt !== input.expectedUpdatedAt) {
    return fail(
      'conflict',
      'Someone saved this entry after you opened it. Reload to see their changes before saving.',
    );
  }

  const fieldErrors: Record<string, string> = {};
  if (ctx.repo.content.slugTaken(ws, draft.slug, existing?.id)) {
    fieldErrors.slug = 'Another entry in this workspace already uses this slug.';
  }
  if (!ctx.repo.authors.exists(draft.authorId)) fieldErrors.authorId = 'Choose an existing author.';
  if (draft.categoryId && !ctx.repo.categories.get(ws, draft.categoryId)) {
    fieldErrors.categoryId = 'This category is not in the current workspace.';
  }
  const workspaceTags = new Set(ctx.repo.tags.list(ws).map((tag) => tag.id));
  if (draft.tagIds.some((id) => !workspaceTags.has(id))) {
    fieldErrors.tagIds = 'One of the tags is not in the current workspace.';
  }
  if (draft.featuredMediaId && !ctx.repo.media.get(ws, draft.featuredMediaId)) {
    fieldErrors.featuredMediaId = 'The featured image is not in the current workspace.';
  }
  if (Object.keys(fieldErrors).length > 0) {
    return fail('validation', 'Some fields need attention before saving.', fieldErrors);
  }

  const now = ctx.now().toISOString();
  const status = nextStatus(input.intent, existing?.status ?? null);
  const publishedAt =
    status === 'published'
      ? (existing?.publishedAt ?? now)
      : status === 'draft'
        ? null
        : (existing?.publishedAt ?? null);
  const write = {
    ...draft,
    status,
    publishedAt,
    // A plain save keeps an existing schedule; only the schedule intent sets a new time.
    scheduledFor:
      status === 'scheduled' ? (input.scheduledFor ?? existing?.scheduledFor ?? null) : null,
    wordCount: countWords(draft.body),
    updatedAt: now,
  };

  const id = existing?.id ?? `ent_${randomUUID()}`;
  ctx.repo.transaction(() => {
    if (existing) {
      ctx.repo.content.update(ws, id, write);
    } else {
      ctx.repo.content.insert(ws, { ...write, id, createdAt: now });
    }
    ctx.repo.activity.record({
      workspaceId: ws,
      actorId: ctx.user.id,
      action: existing
        ? INTENT_ACTIVITY[input.intent]
        : input.intent === 'save'
          ? 'created'
          : INTENT_ACTIVITY[input.intent],
      subjectType: 'content',
      subjectId: id,
      subjectLabel: draft.title,
      detail: status === 'scheduled' ? write.scheduledFor : null,
      createdAt: now,
    });
  });

  const entry = ctx.repo.content.get(ws, id);
  if (!entry) throw new Error(`Entry ${id} vanished after saving.`);
  return { ok: true, entry, created: !existing };
}

const BULK: Record<BulkAction, { status: ContentStatus | null; activity: ActivityAction }> = {
  publish: { status: 'published', activity: 'published' },
  unpublish: { status: 'draft', activity: 'unpublished' },
  archive: { status: 'archived', activity: 'archived' },
  delete: { status: null, activity: 'deleted' },
};

export function bulkUpdateContent(
  ctx: ServiceContext,
  ids: string[],
  action: BulkAction,
): ServiceResult<{ affected: number }> {
  const ws = ctx.workspace.id;
  const entries = ctx.repo.content.getMany(ws, [...new Set(ids)]);
  if (entries.length === 0)
    return fail('not_found', 'None of the selected entries exist in this workspace.');
  const now = ctx.now().toISOString();
  const { status, activity } = BULK[action];

  let affected = 0;
  ctx.repo.transaction(() => {
    const targetIds = entries.map((e) => e.id);
    if (status === null) {
      affected = ctx.repo.content.delete(ws, targetIds);
    } else if (status === 'published') {
      // Entries keep their first publication date when republished.
      for (const entry of entries) {
        affected += ctx.repo.content.setStatus(ws, [entry.id], {
          status,
          updatedAt: now,
          scheduledFor: null,
          publishedAt: entry.publishedAt ?? now,
        });
      }
    } else {
      affected = ctx.repo.content.setStatus(ws, targetIds, {
        status,
        updatedAt: now,
        scheduledFor: null,
        ...(status === 'draft' ? { publishedAt: null } : {}),
      });
    }
    for (const entry of entries) {
      ctx.repo.activity.record({
        workspaceId: ws,
        actorId: ctx.user.id,
        action: activity,
        subjectType: 'content',
        subjectId: status === null ? null : entry.id,
        subjectLabel: entry.title,
        detail: entries.length > 1 ? `Bulk action on ${entries.length} entries` : null,
        createdAt: now,
      });
    }
  });
  return { ok: true, affected };
}

export function duplicateContent(ctx: ServiceContext, id: string): ServiceResult<{ id: string }> {
  const source = ctx.repo.content.get(ctx.workspace.id, id);
  if (!source) return fail('not_found', 'This entry no longer exists.');
  let slug = `${source.slug}-copy`;
  for (let n = 2; ctx.repo.content.slugTaken(ctx.workspace.id, slug); n++)
    slug = `${source.slug}-copy-${n}`;
  const result = saveContent(ctx, {
    intent: 'save',
    draft: {
      title: `${source.title} (copy)`.slice(0, 160),
      slug,
      excerpt: source.excerpt,
      body: source.body,
      type: source.type,
      authorId: source.authorId,
      categoryId: source.categoryId,
      tagIds: source.tagIds,
      featuredMediaId: source.featuredMediaId,
      seoTitle: source.seoTitle,
      seoDescription: source.seoDescription,
    },
  });
  return result.ok ? { ok: true, id: result.entry.id } : result;
}
