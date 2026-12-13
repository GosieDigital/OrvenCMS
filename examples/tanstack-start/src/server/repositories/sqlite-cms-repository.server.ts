import { and, asc, desc, eq, gte, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.server';
import * as t from '../db/schema';
import { mediaKind, type ContentStatus } from '../../lib/domain';
import type { ActivityItem, ContentListRow, MediaItem } from '../../lib/types';
import type { CmsRepository, TaxonomyStore } from './cms-repository';

const likeEscape = (value: string) => `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function mediaUrl(storageKey: string): string {
  return `/uploads/${storageKey}`;
}

const listColumns = {
  id: t.contentEntries.id,
  title: t.contentEntries.title,
  slug: t.contentEntries.slug,
  excerpt: t.contentEntries.excerpt,
  status: t.contentEntries.status,
  type: t.contentEntries.type,
  authorId: t.contentEntries.authorId,
  authorName: t.authors.name,
  categoryId: t.contentEntries.categoryId,
  categoryName: t.categories.name,
  createdAt: t.contentEntries.createdAt,
  updatedAt: t.contentEntries.updatedAt,
  publishedAt: t.contentEntries.publishedAt,
  scheduledFor: t.contentEntries.scheduledFor,
  views: t.contentEntries.views,
  wordCount: t.contentEntries.wordCount,
};

export function createSqliteCmsRepository(db: Db): CmsRepository {
  const listQuery = () =>
    db
      .select(listColumns)
      .from(t.contentEntries)
      .innerJoin(t.authors, eq(t.authors.id, t.contentEntries.authorId))
      .leftJoin(t.categories, eq(t.categories.id, t.contentEntries.categoryId));

  const mediaSelect = (where: SQL | undefined) =>
    db
      .select({
        id: t.media.id,
        filename: t.media.filename,
        title: t.media.title,
        alt: t.media.alt,
        mimeType: t.media.mimeType,
        sizeBytes: t.media.sizeBytes,
        width: t.media.width,
        height: t.media.height,
        storageKey: t.media.storageKey,
        createdAt: t.media.createdAt,
        uploadedByName: t.users.name,
        usageCount: sql<number>`(SELECT count(*) FROM content_entries ce WHERE ce.featured_media_id = "media"."id")`,
      })
      .from(t.media)
      .leftJoin(t.users, eq(t.users.id, t.media.uploadedById))
      .where(where);

  const toMediaItem = (
    row: ReturnType<typeof mediaSelect> extends { all: () => (infer R)[] } ? R : never,
  ): MediaItem & { storageKey: string } => ({
    ...row,
    kind: mediaKind(row.mimeType),
    url: mediaUrl(row.storageKey),
    usageCount: Number(row.usageCount),
  });

  const activityItems = (where: SQL | undefined, limit: number): ActivityItem[] =>
    db
      .select({
        id: t.activity.id,
        action: t.activity.action,
        subjectType: t.activity.subjectType,
        subjectId: t.activity.subjectId,
        subjectLabel: t.activity.subjectLabel,
        detail: t.activity.detail,
        createdAt: t.activity.createdAt,
        actorId: t.users.id,
        actorName: t.users.name,
      })
      .from(t.activity)
      .leftJoin(t.users, eq(t.users.id, t.activity.actorId))
      .where(where)
      .orderBy(desc(t.activity.createdAt), desc(t.activity.id))
      .limit(limit)
      .all()
      .map(({ actorId, actorName, ...rest }) => ({
        ...rest,
        actor: actorId && actorName ? { id: actorId, name: actorName } : null,
      }));

  function taxonomyStore(
    table: typeof t.categories | typeof t.tags,
    countSql: (published: boolean) => SQL<number>,
  ): TaxonomyStore {
    return {
      list(workspaceId) {
        return db
          .select({
            id: table.id,
            name: table.name,
            slug: table.slug,
            description: table.description,
            createdAt: table.createdAt,
            entryCount: countSql(false),
            publishedCount: countSql(true),
          })
          .from(table)
          .where(eq(table.workspaceId, workspaceId))
          .orderBy(sql`${table.name} COLLATE NOCASE`)
          .all()
          .map((r) => ({
            ...r,
            entryCount: Number(r.entryCount),
            publishedCount: Number(r.publishedCount),
          }));
      },
      get(workspaceId, id) {
        return this.list(workspaceId).find((term) => term.id === id) ?? null;
      },
      slugTaken(workspaceId, slug, excludeId) {
        return !!db
          .select({ id: table.id })
          .from(table)
          .where(
            and(
              eq(table.workspaceId, workspaceId),
              eq(table.slug, slug),
              excludeId ? ne(table.id, excludeId) : undefined,
            ),
          )
          .get();
      },
      insert(workspaceId, row) {
        db.insert(table)
          .values({ ...row, workspaceId })
          .run();
      },
      update(workspaceId, id, row) {
        db.update(table)
          .set(row)
          .where(and(eq(table.workspaceId, workspaceId), eq(table.id, id)))
          .run();
      },
      delete(workspaceId, id) {
        db.delete(table)
          .where(and(eq(table.workspaceId, workspaceId), eq(table.id, id)))
          .run();
      },
    };
  }

  const repo: CmsRepository = {
    workspaces: {
      list: () =>
        db
          .select({
            id: t.workspaces.id,
            slug: t.workspaces.slug,
            name: t.workspaces.name,
            description: t.workspaces.description,
          })
          .from(t.workspaces)
          .orderBy(asc(t.workspaces.createdAt), asc(t.workspaces.name))
          .all(),
      get: (id) =>
        db
          .select({
            id: t.workspaces.id,
            slug: t.workspaces.slug,
            name: t.workspaces.name,
            description: t.workspaces.description,
          })
          .from(t.workspaces)
          .where(eq(t.workspaces.id, id))
          .get() ?? null,
      update: (id, patch) => {
        db.update(t.workspaces).set(patch).where(eq(t.workspaces.id, id)).run();
      },
      getSetting<T>(workspaceId: string, key: string) {
        const row = db
          .select({ value: t.settings.value })
          .from(t.settings)
          .where(and(eq(t.settings.workspaceId, workspaceId), eq(t.settings.key, key)))
          .get();
        return row ? (JSON.parse(row.value) as T) : null;
      },
      setSetting(workspaceId, key, value) {
        db.insert(t.settings)
          .values({ workspaceId, key, value: JSON.stringify(value) })
          .onConflictDoUpdate({
            target: [t.settings.workspaceId, t.settings.key],
            set: { value: JSON.stringify(value) },
          })
          .run();
      },
    },

    users: {
      list: () =>
        db
          .select({
            id: t.users.id,
            name: t.users.name,
            email: t.users.email,
            title: t.users.title,
            role: t.users.role,
            status: t.users.status,
            lastActiveAt: t.users.lastActiveAt,
            createdAt: t.users.createdAt,
            authorId: t.authors.id,
          })
          .from(t.users)
          .leftJoin(t.authors, eq(t.authors.userId, t.users.id))
          .orderBy(asc(t.users.createdAt))
          .all(),
      get: (id) =>
        db
          .select({
            id: t.users.id,
            name: t.users.name,
            email: t.users.email,
            title: t.users.title,
            role: t.users.role,
          })
          .from(t.users)
          .where(eq(t.users.id, id))
          .get() ?? null,
      emailExists: (email) =>
        !!db
          .select({ id: t.users.id })
          .from(t.users)
          .where(sql`lower(${t.users.email}) = lower(${email})`)
          .get(),
      insert: (user) => {
        db.insert(t.users)
          .values({ ...user, status: 'invited' })
          .run();
      },
      updateRole: (id, role) => {
        db.update(t.users).set({ role }).where(eq(t.users.id, id)).run();
      },
    },

    authors: {
      list: (workspaceId) =>
        db
          .select({
            id: t.authors.id,
            name: t.authors.name,
            slug: t.authors.slug,
            email: t.authors.email,
            bio: t.authors.bio,
            userId: t.authors.userId,
            entryCount: sql<number>`count(${t.contentEntries.id})`,
            // SUM over a left join with no matching rows is NULL, not 0.
            publishedCount: sql<
              number | null
            >`sum(CASE WHEN ${t.contentEntries.status} = 'published' THEN 1 ELSE 0 END)`,
            draftCount: sql<
              number | null
            >`sum(CASE WHEN ${t.contentEntries.status} IN ('draft','in_review') THEN 1 ELSE 0 END)`,
            totalViews: sql<number>`coalesce(sum(${t.contentEntries.views}), 0)`,
            lastPublishedAt: sql<string | null>`max(${t.contentEntries.publishedAt})`,
          })
          .from(t.authors)
          .leftJoin(
            t.contentEntries,
            and(
              eq(t.contentEntries.authorId, t.authors.id),
              eq(t.contentEntries.workspaceId, workspaceId),
            ),
          )
          .groupBy(t.authors.id)
          .orderBy(desc(sql`count(${t.contentEntries.id})`), asc(t.authors.name))
          .all()
          .map((a) => ({
            ...a,
            entryCount: Number(a.entryCount),
            publishedCount: Number(a.publishedCount ?? 0),
            draftCount: Number(a.draftCount ?? 0),
            totalViews: Number(a.totalViews),
          })),
      exists: (id) =>
        !!db.select({ id: t.authors.id }).from(t.authors).where(eq(t.authors.id, id)).get(),
    },

    content: {
      list(workspaceId, query) {
        const conditions: (SQL | undefined)[] = [eq(t.contentEntries.workspaceId, workspaceId)];
        if (query.q) {
          const pattern = likeEscape(query.q);
          conditions.push(
            or(
              sql`${t.contentEntries.title} LIKE ${pattern} ESCAPE '\\'`,
              sql`${t.contentEntries.excerpt} LIKE ${pattern} ESCAPE '\\'`,
              sql`${t.contentEntries.slug} LIKE ${pattern} ESCAPE '\\'`,
            ),
          );
        }
        if (query.statuses?.length)
          conditions.push(inArray(t.contentEntries.status, query.statuses));
        if (query.types?.length) conditions.push(inArray(t.contentEntries.type, query.types));
        if (query.authorId) conditions.push(eq(t.contentEntries.authorId, query.authorId));
        if (query.categoryId) conditions.push(eq(t.contentEntries.categoryId, query.categoryId));
        if (query.tagId) {
          conditions.push(
            sql`EXISTS (SELECT 1 FROM content_tags ct WHERE ct.entry_id = "content_entries"."id" AND ct.tag_id = ${query.tagId})`,
          );
        }
        if (query.updatedFrom)
          conditions.push(gte(t.contentEntries.updatedAt, `${query.updatedFrom}T00:00:00.000Z`));
        if (query.updatedTo)
          conditions.push(lte(t.contentEntries.updatedAt, `${query.updatedTo}T23:59:59.999Z`));
        const where = and(...conditions);

        const sortColumn = {
          title: sql`${t.contentEntries.title} COLLATE NOCASE`,
          status: t.contentEntries.status,
          type: t.contentEntries.type,
          author: sql`${t.authors.name} COLLATE NOCASE`,
          category: sql`${t.categories.name} COLLATE NOCASE`,
          updatedAt: t.contentEntries.updatedAt,
          createdAt: t.contentEntries.createdAt,
        }[query.sort];
        const order = query.dir === 'asc' ? asc(sortColumn) : desc(sortColumn);

        const total = Number(
          db
            .select({ count: sql<number>`count(*)` })
            .from(t.contentEntries)
            .innerJoin(t.authors, eq(t.authors.id, t.contentEntries.authorId))
            .leftJoin(t.categories, eq(t.categories.id, t.contentEntries.categoryId))
            .where(where)
            .get()?.count ?? 0,
        );
        const pageCount = Math.max(1, Math.ceil(total / query.pageSize));
        const page = Math.min(Math.max(1, query.page), pageCount);
        const rows = listQuery()
          .where(where)
          .orderBy(order, desc(t.contentEntries.id))
          .limit(query.pageSize)
          .offset((page - 1) * query.pageSize)
          .all();
        return { rows, total, page, pageSize: query.pageSize, pageCount };
      },

      get(workspaceId, id) {
        const row = db
          .select({
            ...listColumns,
            body: t.contentEntries.body,
            seoTitle: t.contentEntries.seoTitle,
            seoDescription: t.contentEntries.seoDescription,
            featuredMediaId: t.contentEntries.featuredMediaId,
            authorBio: t.authors.bio,
          })
          .from(t.contentEntries)
          .innerJoin(t.authors, eq(t.authors.id, t.contentEntries.authorId))
          .leftJoin(t.categories, eq(t.categories.id, t.contentEntries.categoryId))
          .where(and(eq(t.contentEntries.workspaceId, workspaceId), eq(t.contentEntries.id, id)))
          .get();
        if (!row) return null;
        const tags = db
          .select({ id: t.tags.id, name: t.tags.name, slug: t.tags.slug })
          .from(t.contentTags)
          .innerJoin(t.tags, eq(t.tags.id, t.contentTags.tagId))
          .where(eq(t.contentTags.entryId, id))
          .orderBy(asc(t.tags.name))
          .all();
        const collections = db
          .select({ id: t.collections.id, name: t.collections.name })
          .from(t.collectionEntries)
          .innerJoin(t.collections, eq(t.collections.id, t.collectionEntries.collectionId))
          .where(eq(t.collectionEntries.entryId, id))
          .all();
        const featured = row.featuredMediaId
          ? (repo.media.get(workspaceId, row.featuredMediaId) ?? null)
          : null;
        const featuredMedia = featured ? (({ storageKey: _key, ...item }) => item)(featured) : null;
        return { ...row, tags, tagIds: tags.map((tag) => tag.id), collections, featuredMedia };
      },

      getMany(workspaceId, ids) {
        if (ids.length === 0) return [];
        return listQuery()
          .where(
            and(eq(t.contentEntries.workspaceId, workspaceId), inArray(t.contentEntries.id, ids)),
          )
          .all();
      },

      slugTaken(workspaceId, slug, excludeId) {
        return !!db
          .select({ id: t.contentEntries.id })
          .from(t.contentEntries)
          .where(
            and(
              eq(t.contentEntries.workspaceId, workspaceId),
              eq(t.contentEntries.slug, slug),
              excludeId ? ne(t.contentEntries.id, excludeId) : undefined,
            ),
          )
          .get();
      },

      insert(workspaceId, { tagIds, ...entry }) {
        db.insert(t.contentEntries)
          .values({ ...entry, workspaceId })
          .run();
        for (const tagId of tagIds)
          db.insert(t.contentTags).values({ entryId: entry.id, tagId }).run();
      },

      update(workspaceId, id, { tagIds, ...entry }) {
        db.update(t.contentEntries)
          .set(entry)
          .where(and(eq(t.contentEntries.workspaceId, workspaceId), eq(t.contentEntries.id, id)))
          .run();
        db.delete(t.contentTags).where(eq(t.contentTags.entryId, id)).run();
        for (const tagId of tagIds) db.insert(t.contentTags).values({ entryId: id, tagId }).run();
      },

      setStatus(workspaceId, ids, patch) {
        if (ids.length === 0) return 0;
        return db
          .update(t.contentEntries)
          .set(patch)
          .where(
            and(eq(t.contentEntries.workspaceId, workspaceId), inArray(t.contentEntries.id, ids)),
          )
          .run().changes;
      },

      delete(workspaceId, ids) {
        if (ids.length === 0) return 0;
        return db
          .delete(t.contentEntries)
          .where(
            and(eq(t.contentEntries.workspaceId, workspaceId), inArray(t.contentEntries.id, ids)),
          )
          .run().changes;
      },

      dueScheduled(workspaceId, nowIso) {
        return listQuery()
          .where(
            and(
              eq(t.contentEntries.workspaceId, workspaceId),
              eq(t.contentEntries.status, 'scheduled'),
              lte(t.contentEntries.scheduledFor, nowIso),
            ),
          )
          .all();
      },

      countByStatus(workspaceId) {
        const counts: Record<ContentStatus, number> = {
          draft: 0,
          in_review: 0,
          scheduled: 0,
          published: 0,
          archived: 0,
        };
        for (const row of db
          .select({ status: t.contentEntries.status, count: sql<number>`count(*)` })
          .from(t.contentEntries)
          .where(eq(t.contentEntries.workspaceId, workspaceId))
          .groupBy(t.contentEntries.status)
          .all()) {
          counts[row.status] = Number(row.count);
        }
        return counts;
      },

      countByType(workspaceId) {
        return db
          .select({ type: t.contentEntries.type, count: sql<number>`count(*)` })
          .from(t.contentEntries)
          .where(eq(t.contentEntries.workspaceId, workspaceId))
          .groupBy(t.contentEntries.type)
          .orderBy(desc(sql`count(*)`))
          .all()
          .map((r) => ({ type: r.type, count: Number(r.count) }));
      },

      recentlyEdited(workspaceId, limit) {
        return listQuery()
          .where(eq(t.contentEntries.workspaceId, workspaceId))
          .orderBy(desc(t.contentEntries.updatedAt))
          .limit(limit)
          .all();
      },

      topByViews(workspaceId, limit) {
        return listQuery()
          .where(
            and(
              eq(t.contentEntries.workspaceId, workspaceId),
              eq(t.contentEntries.status, 'published'),
            ),
          )
          .orderBy(desc(t.contentEntries.views))
          .limit(limit)
          .all();
      },

      byStatus(workspaceId, status, limit, order) {
        const column =
          status === 'scheduled' ? t.contentEntries.scheduledFor : t.contentEntries.updatedAt;
        return listQuery()
          .where(
            and(eq(t.contentEntries.workspaceId, workspaceId), eq(t.contentEntries.status, status)),
          )
          .orderBy(order === 'asc' ? asc(column) : desc(column))
          .limit(limit)
          .all();
      },

      publishedSince(workspaceId, sinceIso) {
        return db
          .select({
            publishedAt: sql<string>`${t.contentEntries.publishedAt}`,
            views: t.contentEntries.views,
          })
          .from(t.contentEntries)
          .where(
            and(
              eq(t.contentEntries.workspaceId, workspaceId),
              inArray(t.contentEntries.status, ['published', 'archived']),
              gte(t.contentEntries.publishedAt, sinceIso),
            ),
          )
          .all();
      },

      search(workspaceId, q, limit) {
        const pattern = likeEscape(q);
        const prefix = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        return db
          .select({
            id: t.contentEntries.id,
            title: t.contentEntries.title,
            status: t.contentEntries.status,
            type: t.contentEntries.type,
            slug: t.contentEntries.slug,
          })
          .from(t.contentEntries)
          .where(
            and(
              eq(t.contentEntries.workspaceId, workspaceId),
              or(
                sql`${t.contentEntries.title} LIKE ${pattern} ESCAPE '\\'`,
                sql`${t.contentEntries.slug} LIKE ${pattern} ESCAPE '\\'`,
              ),
            ),
          )
          .orderBy(
            sql`CASE WHEN ${t.contentEntries.title} LIKE ${prefix} ESCAPE '\\' THEN 0 ELSE 1 END`,
            desc(t.contentEntries.updatedAt),
          )
          .limit(limit)
          .all()
          .map((r) => ({
            kind: 'content' as const,
            id: r.id,
            title: r.title,
            subtitle: `/${r.slug}`,
            status: r.status,
          }));
      },
    },

    // Correlated subqueries are written with explicit table qualifiers. Drizzle renders column
    // references unqualified in a single-table select, and an unqualified "id" inside the
    // subquery would resolve to the inner table instead of the outer row.
    categories: taxonomyStore(t.categories, (published) =>
      published
        ? sql<number>`(SELECT count(*) FROM content_entries ce WHERE ce.category_id = "categories"."id" AND ce.status = 'published')`
        : sql<number>`(SELECT count(*) FROM content_entries ce WHERE ce.category_id = "categories"."id")`,
    ),
    tags: taxonomyStore(t.tags, (published) =>
      published
        ? sql<number>`(SELECT count(*) FROM content_tags ct INNER JOIN content_entries ce ON ce.id = ct.entry_id WHERE ct.tag_id = "tags"."id" AND ce.status = 'published')`
        : sql<number>`(SELECT count(*) FROM content_tags ct WHERE ct.tag_id = "tags"."id")`,
    ),

    media: {
      list(workspaceId, filter) {
        const conditions: (SQL | undefined)[] = [eq(t.media.workspaceId, workspaceId)];
        if (filter.q) {
          const pattern = likeEscape(filter.q);
          conditions.push(
            or(
              sql`${t.media.title} LIKE ${pattern} ESCAPE '\\'`,
              sql`${t.media.filename} LIKE ${pattern} ESCAPE '\\'`,
              sql`${t.media.alt} LIKE ${pattern} ESCAPE '\\'`,
            ),
          );
        }
        if (filter.kind === 'image') conditions.push(sql`${t.media.mimeType} LIKE 'image/%'`);
        if (filter.kind === 'document')
          conditions.push(sql`${t.media.mimeType} NOT LIKE 'image/%'`);
        return mediaSelect(and(...conditions))
          .orderBy(desc(t.media.createdAt))
          .all()
          .map((row) => {
            const { storageKey: _key, ...item } = toMediaItem(row);
            return item;
          });
      },
      get(workspaceId, id) {
        const row = mediaSelect(
          and(eq(t.media.workspaceId, workspaceId), eq(t.media.id, id)),
        ).get();
        return row ? toMediaItem(row) : null;
      },
      findByStorageKey(storageKey) {
        return (
          db
            .select({ mimeType: t.media.mimeType, workspaceId: t.media.workspaceId })
            .from(t.media)
            .where(eq(t.media.storageKey, storageKey))
            .get() ?? null
        );
      },
      insert(row) {
        db.insert(t.media).values(row).run();
      },
      update(workspaceId, id, patch) {
        db.update(t.media)
          .set(patch)
          .where(and(eq(t.media.workspaceId, workspaceId), eq(t.media.id, id)))
          .run();
      },
      delete(workspaceId, id) {
        db.delete(t.media)
          .where(and(eq(t.media.workspaceId, workspaceId), eq(t.media.id, id)))
          .run();
      },
    },

    collections: {
      list(workspaceId) {
        return db
          .select({
            id: t.collections.id,
            name: t.collections.name,
            slug: t.collections.slug,
            description: t.collections.description,
            createdAt: t.collections.createdAt,
            updatedAt: t.collections.updatedAt,
            entryCount: sql<number>`(SELECT count(*) FROM collection_entries ke WHERE ke.collection_id = "collections"."id")`,
            publishedCount: sql<number>`(SELECT count(*) FROM collection_entries ke INNER JOIN content_entries ce ON ce.id = ke.entry_id WHERE ke.collection_id = "collections"."id" AND ce.status = 'published')`,
          })
          .from(t.collections)
          .where(eq(t.collections.workspaceId, workspaceId))
          .orderBy(desc(t.collections.updatedAt))
          .all()
          .map((c) => ({
            ...c,
            entryCount: Number(c.entryCount),
            publishedCount: Number(c.publishedCount),
          }));
      },
      get(workspaceId, id) {
        const summary = this.list(workspaceId).find((c) => c.id === id);
        if (!summary) return null;
        const entries = db
          .select({
            id: t.contentEntries.id,
            title: t.contentEntries.title,
            status: t.contentEntries.status,
            type: t.contentEntries.type,
            updatedAt: t.contentEntries.updatedAt,
            position: t.collectionEntries.position,
          })
          .from(t.collectionEntries)
          .innerJoin(t.contentEntries, eq(t.contentEntries.id, t.collectionEntries.entryId))
          .where(eq(t.collectionEntries.collectionId, id))
          .orderBy(asc(t.collectionEntries.position))
          .all();
        return { ...summary, entries };
      },
      slugTaken(workspaceId, slug, excludeId) {
        return !!db
          .select({ id: t.collections.id })
          .from(t.collections)
          .where(
            and(
              eq(t.collections.workspaceId, workspaceId),
              eq(t.collections.slug, slug),
              excludeId ? ne(t.collections.id, excludeId) : undefined,
            ),
          )
          .get();
      },
      insert(workspaceId, { now, ...row }) {
        db.insert(t.collections)
          .values({ ...row, workspaceId, createdAt: now, updatedAt: now })
          .run();
      },
      update(workspaceId, id, { now, ...row }) {
        db.update(t.collections)
          .set({ ...row, updatedAt: now })
          .where(and(eq(t.collections.workspaceId, workspaceId), eq(t.collections.id, id)))
          .run();
      },
      delete(workspaceId, id) {
        db.delete(t.collections)
          .where(and(eq(t.collections.workspaceId, workspaceId), eq(t.collections.id, id)))
          .run();
      },
      setEntries(workspaceId, id, entryIds, now) {
        db.delete(t.collectionEntries).where(eq(t.collectionEntries.collectionId, id)).run();
        entryIds.forEach((entryId, position) => {
          db.insert(t.collectionEntries).values({ collectionId: id, entryId, position }).run();
        });
        db.update(t.collections)
          .set({ updatedAt: now })
          .where(and(eq(t.collections.workspaceId, workspaceId), eq(t.collections.id, id)))
          .run();
      },
    },

    activity: {
      record(entry) {
        const id = `act_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        db.insert(t.activity)
          .values({ id, detail: null, ...entry })
          .run();
      },
      page(workspaceId, filter) {
        const conditions: (SQL | undefined)[] = [eq(t.activity.workspaceId, workspaceId)];
        if (filter.actions?.length) conditions.push(inArray(t.activity.action, filter.actions));
        if (filter.subjectTypes?.length)
          conditions.push(inArray(t.activity.subjectType, filter.subjectTypes));
        if (filter.actorId) conditions.push(eq(t.activity.actorId, filter.actorId));
        if (filter.q)
          conditions.push(sql`${t.activity.subjectLabel} LIKE ${likeEscape(filter.q)} ESCAPE '\\'`);
        const base = and(...conditions);
        const total = Number(
          db
            .select({ count: sql<number>`count(*)` })
            .from(t.activity)
            .where(base)
            .get()?.count ?? 0,
        );
        let where = base;
        if (filter.cursor) {
          const [createdAt, id] = filter.cursor.split('|');
          if (createdAt && id) {
            where = and(
              base,
              or(
                sql`${t.activity.createdAt} < ${createdAt}`,
                and(eq(t.activity.createdAt, createdAt), sql`${t.activity.id} < ${id}`),
              ),
            );
          }
        }
        const items = activityItems(where, filter.limit + 1);
        const hasMore = items.length > filter.limit;
        const pageItems = hasMore ? items.slice(0, filter.limit) : items;
        const last = pageItems[pageItems.length - 1];
        return {
          items: pageItems,
          total,
          nextCursor: hasMore && last ? `${last.createdAt}|${last.id}` : null,
        };
      },
      recent(workspaceId, limit, excludeActorId) {
        return activityItems(
          and(
            eq(t.activity.workspaceId, workspaceId),
            excludeActorId
              ? or(ne(t.activity.actorId, excludeActorId), sql`${t.activity.actorId} IS NULL`)
              : undefined,
          ),
          limit,
        );
      },
      countSince(workspaceId, sinceIso, excludeActorId) {
        return Number(
          db
            .select({ count: sql<number>`count(*)` })
            .from(t.activity)
            .where(
              and(
                eq(t.activity.workspaceId, workspaceId),
                sql`${t.activity.createdAt} > ${sinceIso}`,
                excludeActorId
                  ? or(ne(t.activity.actorId, excludeActorId), sql`${t.activity.actorId} IS NULL`)
                  : undefined,
              ),
            )
            .get()?.count ?? 0,
        );
      },
    },

    transaction(fn) {
      return db.transaction(() => fn());
    },
  };

  return repo;
}

export type { ContentListRow };
