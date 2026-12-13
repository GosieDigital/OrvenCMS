import type {
  ContentEntry,
  ContentEntryRepository,
  ContentEntryVersion,
  EntryReference,
  MediaAsset,
  MediaRepository,
} from '@orven/content';
import { ConflictError, type ConflictReason } from '@orven/core';
import { sql, type Selectable } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { translateDatabaseError } from '../errors.js';
import type { ContentEntriesTable, ContentEntryVersionsTable } from '../schema.js';
import { isUuid, paginate, uuidsOnly } from './shared.js';

interface ContentConflict {
  message: string;
  reason: ConflictReason;
  field?: string;
}

/**
 * Messages and stable reasons for the content unique constraints (same wording and
 * reasons as the in-memory fakes). Constraint names stay internal.
 */
const CONTENT_CONFLICTS: Record<string, ContentConflict> = {
  content_entries_document_locale_key: {
    message: 'This document already exists in that locale',
    reason: 'locale_exists',
  },
  content_entries_slug_key: { message: 'Slug already in use', reason: 'slug_taken', field: 'slug' },
  content_entries_published_slug_key: {
    message: 'Slug already in use by a published entry',
    reason: 'published_slug_taken',
    field: 'slug',
  },
  content_entries_single_key: {
    message: 'A single entry already exists',
    reason: 'single_entry_exists',
  },
  content_entry_versions_revision_key: {
    message: 'This revision is already published',
    reason: 'stale_revision',
  },
  media_assets_storage_key_key: {
    message: 'A media asset with this storage key already exists',
    reason: 'already_exists',
  },
};

const STALE_REVISION = 'The entry was changed by someone else; reload and retry';
const ENTRY_IN_USE = 'This entry is used by other content; remove it from that content first';
const REFERENCE_GONE = 'A referenced record was deleted; reload and retry';

/**
 * Whether the draft or published data of any entry of the organization (other
 * than `exceptEntryId`) contains `id`. A UUID cannot occur by accident, so a
 * text search over the JSON is exact enough. Run it after locking the
 * referenced row, so a reference committed meanwhile is seen (READ COMMITTED
 * takes a new snapshot per statement).
 */
export async function contentReferences(
  db: OrvenKysely,
  organizationId: string,
  id: string,
  exceptEntryId?: string,
): Promise<boolean> {
  const pattern = `%${id}%`;
  let query = db
    .selectFrom('contentEntries')
    .select('id')
    .where('organizationId', '=', organizationId)
    .where((eb) =>
      eb.or([
        eb(sql<string>`${sql.ref('data')}::text`, 'like', pattern),
        eb(sql<string>`${sql.ref('publishedData')}::text`, 'like', pattern),
      ]),
    );
  if (exceptEntryId !== undefined) query = query.where('id', '!=', exceptEntryId);
  return (await query.limit(1).executeTakeFirst()) !== undefined;
}

/**
 * D7: locks the dishes and entries that written data references (`FOR KEY
 * SHARE`, which ordinary updates of those rows do not wait for) and fails when
 * one is gone. A delete locks its row `FOR UPDATE` before looking for
 * references, so either the delete sees this write's reference and refuses,
 * or this write waits for the delete and then finds the row missing.
 */
async function lockReferences(
  trx: OrvenKysely,
  organizationId: string,
  references: readonly EntryReference[] | undefined,
  selfId: string,
): Promise<void> {
  const wanted = (target: string) => [
    ...new Set(
      (references ?? [])
        .filter((reference) => reference.target === target && reference.id !== selfId)
        .map((reference) => reference.id),
    ),
  ];
  const dishIds = wanted('dish');
  const entryIds = wanted('entry');
  if (dishIds.length > 0) {
    const valid = uuidsOnly(dishIds);
    const rows =
      valid.length === 0
        ? []
        : await trx
            .selectFrom('dishes')
            .select('id')
            .where('organizationId', '=', organizationId)
            .where('id', 'in', valid)
            .forKeyShare()
            .execute();
    if (rows.length !== dishIds.length) throw new ConflictError(REFERENCE_GONE);
  }
  if (entryIds.length > 0) {
    const valid = uuidsOnly(entryIds);
    const rows =
      valid.length === 0
        ? []
        : await trx
            .selectFrom('contentEntries')
            .select('id')
            .where('organizationId', '=', organizationId)
            .where('id', 'in', valid)
            .forKeyShare()
            .execute();
    if (rows.length !== entryIds.length) throw new ConflictError(REFERENCE_GONE);
  }
}

/** Like `withErrorTranslation`, with specific messages for content constraints. */
async function withContentErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const translated = translateDatabaseError(error);
    if (translated instanceof ConflictError) {
      const constraint = translated.details?.constraint;
      const conflict = typeof constraint === 'string' ? CONTENT_CONFLICTS[constraint] : undefined;
      if (conflict !== undefined) {
        throw new ConflictError(conflict.message, {
          cause: error,
          reason: conflict.reason,
          details: { constraint, ...(conflict.field !== undefined && { field: conflict.field }) },
        });
      }
    }
    throw translated;
  }
}

function toEntry(row: Selectable<ContentEntriesTable>): ContentEntry {
  return { ...row };
}

function toVersion(row: Selectable<ContentEntryVersionsTable>): ContentEntryVersion {
  return { ...row };
}

/** Column values for writing an entry; JSONB documents are serialized. */
function entryColumns(entry: ContentEntry) {
  return {
    ...entry,
    data: JSON.stringify(entry.data),
    publishedData: entry.publishedData === null ? null : JSON.stringify(entry.publishedData),
  };
}

/** A SQL predicate that matches nothing (empty access lists). */
const nothing = sql<boolean>`false`;

/**
 * PostgreSQL implementation of the content entry port. Every statement is
 * scoped by `organization_id`; access filters are applied in SQL.
 */
export function createContentEntryRepository(db: OrvenKysely): ContentEntryRepository {
  const save = async (
    trx: OrvenKysely,
    entry: ContentEntry,
    expectedRevision: number,
  ): Promise<ContentEntry> => {
    const {
      id,
      organizationId,
      createdAt: _createdAt,
      createdBy: _createdBy,
      ...changes
    } = entryColumns(entry);
    const row = await trx
      .updateTable('contentEntries')
      .set(changes)
      .where('organizationId', '=', organizationId)
      .where('id', '=', id)
      .where('revision', '=', expectedRevision)
      .returningAll()
      .executeTakeFirst();
    if (!row) {
      throw new ConflictError(STALE_REVISION, {
        reason: 'stale_revision',
        details: { id, expectedRevision },
      });
    }
    return toEntry(row);
  };

  return {
    create: (entry, references) =>
      withContentErrors(() =>
        db.transaction().execute(async (trx) => {
          await lockReferences(trx, entry.organizationId, references, entry.id);
          return toEntry(
            await trx
              .insertInto('contentEntries')
              .values(entryColumns(entry))
              .returningAll()
              .executeTakeFirstOrThrow(),
          );
        }),
      ),

    findById: async (organizationId, id) => {
      if (!isUuid(id)) return null;
      const row = await db
        .selectFrom('contentEntries')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? toEntry(row) : null;
    },

    findByIds: async (organizationId, ids) => {
      const validIds = uuidsOnly(ids);
      if (validIds.length === 0) return [];
      const rows = await db
        .selectFrom('contentEntries')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('id', 'in', validIds)
        .orderBy('id')
        .execute();
      return rows.map(toEntry);
    },

    list: (organizationId, filter, access, page) =>
      withContentErrors(async () => {
        let query = db
          .selectFrom('contentEntries')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('contentType', '=', filter.contentType);
        if (filter.locale !== undefined) query = query.where('locale', '=', filter.locale);
        if (filter.status !== undefined) query = query.where('status', '=', filter.status);
        if (filter.brandId !== undefined) query = query.where('brandId', '=', filter.brandId);
        if (filter.locationId !== undefined) {
          query = query.where('locationId', '=', filter.locationId);
        }
        if (filter.documentId !== undefined) {
          query = query.where('documentId', '=', filter.documentId);
        }
        if (access.brandIds !== undefined || access.locationIds !== undefined) {
          // Restricted callers see entries of their brands or locations only;
          // organization-level entries (brand_id IS NULL) never match.
          const brandIds = access.brandIds ?? [];
          const locationIds = access.locationIds ?? [];
          query = query.where((eb) =>
            eb.or([
              brandIds.length > 0 ? eb('brandId', 'in', brandIds) : nothing,
              locationIds.length > 0 ? eb('locationId', 'in', locationIds) : nothing,
            ]),
          );
        }
        const result = await paginate(query, 'id', page);
        return { ...result, items: result.items.map(toEntry) };
      }),

    update: (entry, expectedRevision, references) =>
      withContentErrors(() =>
        db.transaction().execute(async (trx) => {
          await lockReferences(trx, entry.organizationId, references, entry.id);
          return save(trx, entry, expectedRevision);
        }),
      ),

    publish: (entry, version, expectedRevision, references) =>
      withContentErrors(() =>
        db.transaction().execute(async (trx) => {
          await lockReferences(trx, entry.organizationId, references, entry.id);
          const saved = await save(trx, entry, expectedRevision);
          await trx
            .insertInto('contentEntryVersions')
            .values({
              ...version,
              // The version always belongs to the saved entry's organization.
              organizationId: saved.organizationId,
              entryId: saved.id,
              data: JSON.stringify(version.data),
            })
            .execute();
          return saved;
        }),
      ),

    delete: async (organizationId, id) => {
      if (!isUuid(id)) return;
      await db.transaction().execute(async (trx) => {
        // Lock first, then look for references (see lockReferences).
        const row = await trx
          .selectFrom('contentEntries')
          .select('id')
          .where('organizationId', '=', organizationId)
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return;
        if (await contentReferences(trx, organizationId, id, id)) {
          throw new ConflictError(ENTRY_IN_USE, { reason: 'reference_conflict' });
        }
        // Versions are removed by the composite foreign key (ON DELETE CASCADE).
        await trx
          .deleteFrom('contentEntries')
          .where('organizationId', '=', organizationId)
          .where('id', '=', id)
          .execute();
      });
    },

    referencesId: async (organizationId, id) =>
      isUuid(id) ? contentReferences(db, organizationId, id) : false,

    listVersions: async (organizationId, entryId) => {
      if (!isUuid(entryId)) return [];
      const rows = await db
        .selectFrom('contentEntryVersions')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('entryId', '=', entryId)
        .orderBy('revision', 'desc')
        .execute();
      return rows.map(toVersion);
    },

    findPublished: async (organizationId, lookup) => {
      const query = db
        .selectFrom('contentEntries')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('status', '=', 'published')
        .where('contentType', '=', lookup.contentType)
        .where('locale', '=', lookup.locale)
        // `=` / `IS NULL` rather than IS NOT DISTINCT FROM, which B-tree indexes
        // cannot use: delivery must hit content_entries_published_slug_key.
        .where('publishedSlug', lookup.slug === null ? 'is' : '=', lookup.slug)
        .where('brandId', lookup.brandId === null ? 'is' : '=', lookup.brandId)
        .where('locationId', lookup.locationId === null ? 'is' : '=', lookup.locationId);
      // With a slug the unique index allows one row at most; ordering would
      // only steer the planner away from that index.
      const row = await (lookup.slug === null ? query.orderBy('id') : query).executeTakeFirst();
      return row ? toEntry(row) : null;
    },

    listPublished: (organizationId, filter, page) =>
      withContentErrors(async () => {
        const query = db
          .selectFrom('contentEntries')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('status', '=', 'published')
          .where('contentType', '=', filter.contentType)
          .where('locale', '=', filter.locale)
          .where('brandId', 'is not distinct from', filter.brandId)
          .where('locationId', 'is not distinct from', filter.locationId);
        const result = await paginate(query, 'id', page);
        return { ...result, items: result.items.map(toEntry) };
      }),
  };
}

/** PostgreSQL implementation of the media metadata port (bytes live in a media store). */
export function createMediaRepository(db: OrvenKysely): MediaRepository {
  return {
    create: (asset: MediaAsset) =>
      withContentErrors(() =>
        db.insertInto('mediaAssets').values(asset).returningAll().executeTakeFirstOrThrow(),
      ),

    findById: async (organizationId, id) => {
      if (!isUuid(id)) return null;
      return (
        (await db
          .selectFrom('mediaAssets')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', '=', id)
          .executeTakeFirst()) ?? null
      );
    },

    findByIds: async (organizationId, ids) => {
      const validIds = uuidsOnly(ids);
      if (validIds.length === 0) return [];
      return db
        .selectFrom('mediaAssets')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('id', 'in', validIds)
        .orderBy('id')
        .execute();
    },

    list: (organizationId, access, page) =>
      withContentErrors(() => {
        let query = db
          .selectFrom('mediaAssets')
          .selectAll()
          .where('organizationId', '=', organizationId);
        if (access.brandIds !== undefined || access.locationIds !== undefined) {
          // Same rule as content entries: restricted callers see their brands'
          // and locations' assets; organization-wide assets never match.
          const brandIds = access.brandIds ?? [];
          const locationIds = access.locationIds ?? [];
          query = query.where((eb) =>
            eb.or([
              brandIds.length > 0 ? eb('brandId', 'in', brandIds) : nothing,
              locationIds.length > 0 ? eb('locationId', 'in', locationIds) : nothing,
            ]),
          );
        }
        return paginate(query, 'id', page);
      }),

    updateAlt: async (organizationId, id, alt) => {
      if (!isUuid(id)) return null;
      return (
        (await db
          .updateTable('mediaAssets')
          .set({ alt })
          .where('organizationId', '=', organizationId)
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirst()) ?? null
      );
    },

    delete: async (organizationId, id) => {
      if (!isUuid(id)) return;
      await db
        .deleteFrom('mediaAssets')
        .where('organizationId', '=', organizationId)
        .where('id', '=', id)
        .execute();
    },
  };
}
