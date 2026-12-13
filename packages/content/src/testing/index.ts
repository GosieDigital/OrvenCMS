/* eslint-disable @typescript-eslint/require-await -- synchronous in-memory fakes implement async ports */
import { ConflictError } from '@orven/core';
import type {
  ContentEntry,
  ContentEntryRepository,
  ContentEntryVersion,
  ContentPage,
  ContentPageRequest,
  EntryReference,
  MediaAsset,
  MediaRepository,
  MediaStore,
} from '../service/ports.js';

/** Same wording as the PostgreSQL repository. */
const ENTRY_IN_USE = 'This entry is used by other content; remove it from that content first';
const REFERENCE_GONE = 'A referenced record was deleted; reload and retry';

/**
 * In-memory implementations of the content ports for unit tests. They enforce
 * the same uniqueness and tenancy rules as the PostgreSQL repositories.
 */

function paginate<T extends { id: string }>(items: T[], page: ContentPageRequest): ContentPage<T> {
  const sorted = [...items].sort((left, right) => left.id.localeCompare(right.id));
  const start =
    page.cursor === undefined ? sorted : sorted.filter((item) => item.id > (page.cursor ?? ''));
  const slice = start.slice(0, page.limit + 1);
  const hasMore = slice.length > page.limit;
  const result = hasMore ? slice.slice(0, page.limit) : slice;
  return {
    items: result.map((item) => structuredClone(item)),
    nextCursor: hasMore ? (result.at(-1)?.id ?? null) : null,
  };
}

const sameScope = (
  left: { brandId: string | null; locationId: string | null },
  right: { brandId: string | null; locationId: string | null },
) => left.brandId === right.brandId && left.locationId === right.locationId;

/** One write as the repository received it (for tests that check what a use case passes on). */
export interface RecordedEntryWrite {
  readonly operation: 'create' | 'update' | 'publish';
  readonly entryId: string;
  readonly references: readonly EntryReference[] | undefined;
}

export function createInMemoryContentEntryRepository(): ContentEntryRepository & {
  readonly rows: Map<string, ContentEntry>;
  /** Every create, update and publish call in order, with the references passed. */
  readonly writes: RecordedEntryWrite[];
} {
  const rows = new Map<string, ContentEntry>();
  const versions: ContentEntryVersion[] = [];
  const writes: RecordedEntryWrite[] = [];
  const record = (
    operation: RecordedEntryWrite['operation'],
    entryId: string,
    references: readonly EntryReference[] | undefined,
  ) => {
    writes.push({
      operation,
      entryId,
      references: references === undefined ? undefined : structuredClone([...references]),
    });
  };

  const assertUnique = (entry: ContentEntry) => {
    for (const other of rows.values()) {
      if (other.id === entry.id || other.organizationId !== entry.organizationId) continue;
      if (other.documentId === entry.documentId && other.locale === entry.locale) {
        throw new ConflictError('This document already exists in that locale', {
          reason: 'locale_exists',
        });
      }
      if (
        other.contentType === entry.contentType &&
        other.locale === entry.locale &&
        other.slug === entry.slug &&
        sameScope(other, entry)
      ) {
        throw entry.slug === null
          ? new ConflictError('A single entry already exists', { reason: 'single_entry_exists' })
          : new ConflictError('Slug already in use', {
              reason: 'slug_taken',
              details: { field: 'slug' },
            });
      }
      if (
        entry.publishedSlug !== null &&
        other.publishedSlug === entry.publishedSlug &&
        other.contentType === entry.contentType &&
        other.locale === entry.locale &&
        sameScope(other, entry)
      ) {
        throw new ConflictError('Slug already in use by a published entry', {
          reason: 'published_slug_taken',
          details: { field: 'slug' },
        });
      }
    }
  };
  /** Entry references must still exist (the PostgreSQL repository locks them). */
  const assertEntryReferences = (
    organizationId: string,
    references: readonly EntryReference[] | undefined,
  ) => {
    for (const reference of references ?? []) {
      if (reference.target !== 'entry') continue;
      if (rows.get(reference.id)?.organizationId !== organizationId) {
        throw new ConflictError(REFERENCE_GONE);
      }
    }
  };

  const save = (entry: ContentEntry, expectedRevision: number) => {
    const current = rows.get(entry.id);
    if (current?.organizationId !== entry.organizationId || current.revision !== expectedRevision) {
      throw new ConflictError('The entry was changed by someone else; reload and retry', {
        reason: 'stale_revision',
        ...(current?.organizationId === entry.organizationId && {
          details: { currentRevision: current.revision },
        }),
      });
    }
    assertUnique(entry);
    rows.set(entry.id, structuredClone(entry));
    return structuredClone(entry);
  };

  return {
    rows,
    writes,
    async create(entry, references) {
      record('create', entry.id, references);
      assertEntryReferences(entry.organizationId, references);
      assertUnique(entry);
      rows.set(entry.id, structuredClone(entry));
      return structuredClone(entry);
    },
    async findById(organizationId, id) {
      const entry = rows.get(id);
      return entry?.organizationId === organizationId ? structuredClone(entry) : null;
    },
    async findByIds(organizationId, ids) {
      return ids
        .map((id) => rows.get(id))
        .filter((entry): entry is ContentEntry => entry?.organizationId === organizationId)
        .map((entry) => structuredClone(entry));
    },
    async list(organizationId, filter, access, page) {
      const items = [...rows.values()].filter(
        (entry) =>
          entry.organizationId === organizationId &&
          entry.contentType === filter.contentType &&
          (filter.locale === undefined || entry.locale === filter.locale) &&
          (filter.status === undefined || entry.status === filter.status) &&
          (filter.brandId === undefined || entry.brandId === filter.brandId) &&
          (filter.locationId === undefined || entry.locationId === filter.locationId) &&
          (filter.documentId === undefined || entry.documentId === filter.documentId) &&
          (access.brandIds === undefined && access.locationIds === undefined
            ? true
            : (entry.brandId !== null && (access.brandIds ?? []).includes(entry.brandId)) ||
              (entry.locationId !== null && (access.locationIds ?? []).includes(entry.locationId))),
      );
      return paginate(items, page);
    },
    async update(entry, expectedRevision, references) {
      record('update', entry.id, references);
      assertEntryReferences(entry.organizationId, references);
      return save(entry, expectedRevision);
    },
    async publish(entry, version, expectedRevision, references) {
      record('publish', entry.id, references);
      assertEntryReferences(entry.organizationId, references);
      if (
        versions.some(
          (other) => other.entryId === version.entryId && other.revision === version.revision,
        )
      ) {
        throw new ConflictError('This revision is already published', { reason: 'stale_revision' });
      }
      const saved = save(entry, expectedRevision);
      versions.push(structuredClone(version));
      return saved;
    },
    async referencesId(organizationId, id) {
      return [...rows.values()].some(
        (row) =>
          row.organizationId === organizationId &&
          (JSON.stringify(row.data).includes(id) ||
            JSON.stringify(row.publishedData ?? {}).includes(id)),
      );
    },
    async delete(organizationId, id) {
      if (rows.get(id)?.organizationId !== organizationId) return;
      const referenced = [...rows.values()].some(
        (row) =>
          row.id !== id &&
          row.organizationId === organizationId &&
          (JSON.stringify(row.data).includes(id) ||
            JSON.stringify(row.publishedData ?? {}).includes(id)),
      );
      if (referenced) throw new ConflictError(ENTRY_IN_USE, { reason: 'reference_conflict' });
      rows.delete(id);
      for (let index = versions.length - 1; index >= 0; index -= 1) {
        if (versions[index]?.entryId === id) versions.splice(index, 1);
      }
    },
    async listVersions(organizationId, entryId) {
      return versions
        .filter(
          (version) => version.organizationId === organizationId && version.entryId === entryId,
        )
        .sort((left, right) => right.revision - left.revision)
        .map((version) => structuredClone(version));
    },
    async findPublished(organizationId, lookup) {
      const entry = [...rows.values()].find(
        (candidate) =>
          candidate.organizationId === organizationId &&
          candidate.status === 'published' &&
          candidate.contentType === lookup.contentType &&
          candidate.locale === lookup.locale &&
          candidate.publishedSlug === lookup.slug &&
          sameScope(candidate, lookup),
      );
      return entry ? structuredClone(entry) : null;
    },
    async listPublished(organizationId, filter, page) {
      return paginate(
        [...rows.values()].filter(
          (entry) =>
            entry.organizationId === organizationId &&
            entry.status === 'published' &&
            entry.contentType === filter.contentType &&
            entry.locale === filter.locale &&
            sameScope(entry, filter),
        ),
        page,
      );
    },
  };
}

export function createInMemoryMediaRepository(): MediaRepository {
  const rows = new Map<string, MediaAsset>();
  return {
    async create(asset) {
      rows.set(asset.id, structuredClone(asset));
      return structuredClone(asset);
    },
    async findById(organizationId, id) {
      const asset = rows.get(id);
      return asset?.organizationId === organizationId ? structuredClone(asset) : null;
    },
    async findByIds(organizationId, ids) {
      return ids
        .map((id) => rows.get(id))
        .filter((asset): asset is MediaAsset => asset?.organizationId === organizationId)
        .map((asset) => structuredClone(asset));
    },
    async list(organizationId, access, page) {
      const restricted = access.brandIds !== undefined || access.locationIds !== undefined;
      return paginate(
        [...rows.values()].filter(
          (asset) =>
            asset.organizationId === organizationId &&
            (!restricted ||
              (asset.brandId !== null && (access.brandIds ?? []).includes(asset.brandId)) ||
              (asset.locationId !== null && (access.locationIds ?? []).includes(asset.locationId))),
        ),
        page,
      );
    },
    async updateAlt(organizationId, id, alt) {
      const asset = rows.get(id);
      if (asset?.organizationId !== organizationId) return null;
      asset.alt = alt;
      return structuredClone(asset);
    },
    async delete(organizationId, id) {
      if (rows.get(id)?.organizationId === organizationId) rows.delete(id);
    },
  };
}

export function createInMemoryMediaStore(baseUrl = ''): MediaStore & {
  readonly files: Map<string, { data: Uint8Array; contentType: string }>;
} {
  const files = new Map<string, { data: Uint8Array; contentType: string }>();
  return {
    files,
    async put(key, data, contentType) {
      files.set(key, { data, contentType });
    },
    async get(key) {
      return files.get(key)?.data ?? null;
    },
    async delete(key) {
      files.delete(key);
    },
    url: (key) => `${baseUrl}/${key}`,
  };
}
