import type { ResourceScope } from '@orven/core';
import type { AccessFilter, TenantContext } from '@orven/permissions';
import type { JsonObject } from '../engine/json.js';
import type { PublicationStatus } from '../publication.js';

/** A stored content entry (one document in one locale). */
export interface ContentEntry {
  id: string;
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  contentType: string;
  /** Groups the locale variants of the same document. */
  documentId: string;
  locale: string;
  template: string | null;
  title: string;
  /** Collection types: URL segment. Single types: null. */
  slug: string | null;
  /** Working copy (draft) validated by the schema registry. */
  data: JsonObject;
  schemaVersion: number;
  /** Incremented on every change; used for optimistic concurrency. */
  revision: number;
  status: PublicationStatus;
  /** Snapshot delivered to the public; only changes on publish. */
  publishedData: JsonObject | null;
  publishedTitle: string | null;
  /**
   * Slug of the published snapshot. Public delivery looks entries up by this
   * value, so renaming the draft slug only takes effect on the next publish.
   */
  publishedSlug: string | null;
  publishedTemplate: string | null;
  publishedRevision: number | null;
  publishedAt: Date | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** An immutable published revision (history). */
export interface ContentEntryVersion {
  id: string;
  organizationId: string;
  entryId: string;
  revision: number;
  schemaVersion: number;
  template: string | null;
  title: string;
  slug: string | null;
  data: JsonObject;
  publishedBy: string | null;
  publishedAt: Date;
}

export interface ContentPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ContentPageRequest {
  limit: number;
  cursor?: string | undefined;
}

export interface EntryListFilter {
  contentType: string;
  locale?: string | undefined;
  status?: PublicationStatus | undefined;
  brandId?: string | undefined;
  locationId?: string | undefined;
  documentId?: string | undefined;
}

export interface PublishedLookup {
  contentType: string;
  locale: string;
  /** Published slug (`publishedSlug`); null for single types. */
  slug: string | null;
  brandId: string | null;
  locationId: string | null;
}

/**
 * Persistence port for content entries. Every method is scoped by
 * `organizationId`; implementations must never return rows of another
 * organization and must apply the access filter in SQL. Entries at
 * organization level are visible only without brand/location restrictions.
 */
/**
 * A record that written entry data references (from the schema's reference
 * fields). Repositories use it to keep referenced records from being deleted
 * while the write is in flight (D7).
 */
export interface EntryReference {
  target: string;
  id: string;
}

export interface ContentEntryRepository {
  /**
   * Throws `ConflictError` on a duplicate slug, single-type entry or document
   * locale, and when a referenced record (for `references`) no longer exists.
   * Implementations must make this check atomic with the write against a
   * concurrent delete of the referenced record (for example by locking it).
   */
  create(entry: ContentEntry, references?: readonly EntryReference[]): Promise<ContentEntry>;
  findById(organizationId: string, id: string): Promise<ContentEntry | null>;
  findByIds(organizationId: string, ids: readonly string[]): Promise<ContentEntry[]>;
  list(
    organizationId: string,
    filter: EntryListFilter,
    access: AccessFilter,
    page: ContentPageRequest,
  ): Promise<ContentPage<ContentEntry>>;
  /** Saves when the stored revision equals `expectedRevision`, else `ConflictError`. */
  update(
    entry: ContentEntry,
    expectedRevision: number,
    references?: readonly EntryReference[],
  ): Promise<ContentEntry>;
  /**
   * Saves the entry and appends the version in one transaction (optimistic,
   * like update). Throws `ConflictError` when another published entry of the
   * same type, locale and scope already uses the published slug.
   */
  publish(
    entry: ContentEntry,
    version: ContentEntryVersion,
    expectedRevision: number,
    references?: readonly EntryReference[],
  ): Promise<ContentEntry>;
  /**
   * Deletes the entry with its versions. Throws `ConflictError` when the draft
   * or published data of another entry references it (D7: no cascade). The
   * check and the delete are atomic against a concurrent write that adds a
   * reference.
   */
  delete(organizationId: string, id: string): Promise<void>;
  /**
   * Whether the draft or published data of any entry in the organization
   * contains `id` (e.g. a media asset id). Used to refuse deleting media that
   * content still uses. Stored versions are not searched.
   */
  referencesId(organizationId: string, id: string): Promise<boolean>;
  listVersions(organizationId: string, entryId: string): Promise<ContentEntryVersion[]>;
  findPublished(organizationId: string, lookup: PublishedLookup): Promise<ContentEntry | null>;
  listPublished(
    organizationId: string,
    filter: {
      contentType: string;
      locale: string;
      brandId: string | null;
      locationId: string | null;
    },
    page: ContentPageRequest,
  ): Promise<ContentPage<ContentEntry>>;
}

export type ResolveMode = 'draft' | 'published';

export interface ResolveRequest {
  organizationId: string;
  ids: readonly string[];
  /** `published` must only return records that are publicly visible. */
  mode: ResolveMode;
  /**
   * The requesting user (draft mode). Resolvers apply the user's access filter
   * for their own resource type. Undefined for public delivery.
   */
  tenant?: TenantContext | undefined;
  locale?: string | undefined;
}

/**
 * Resolves references (dish, location, brand, media, entry, …) to delivery
 * representations, so content stores ids only and never duplicates domain data.
 * Ids that do not exist, belong to another organization or are not visible in
 * the requested mode are omitted from the result.
 */
export interface ReferenceResolver {
  target: string;
  resolve(request: ResolveRequest): Promise<Map<string, JsonObject>>;
}

/** Verifies that a brand/location belongs to an organization and returns its scope. */
export type ScopeResolver = (
  organizationId: string,
  target: { brandId?: string | null | undefined; locationId?: string | null | undefined },
) => Promise<ResourceScope>;

/**
 * Optional check that a verified scope may receive new entries or media, run
 * after the permission check (e.g. gastronomy refuses archived brands and
 * locations, ADR 0017). Throws to refuse.
 */
export type ScopeWriteGuard = (scope: ResourceScope) => Promise<void>;

/** A file in the media library (metadata; bytes live in a media store). */
/**
 * Media metadata. Like content entries, an asset belongs to the organization
 * (`brandId` and `locationId` null), to one brand, or to one location of a
 * brand; `media:read` / `media:write` are checked at that scope.
 */
export interface MediaAsset {
  id: string;
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  storageKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  alt: string | null;
  createdBy: string | null;
  createdAt: Date;
}

export interface MediaRepository {
  create(asset: MediaAsset): Promise<MediaAsset>;
  findById(organizationId: string, id: string): Promise<MediaAsset | null>;
  findByIds(organizationId: string, ids: readonly string[]): Promise<MediaAsset[]>;
  /** Applies the access filter in storage: restricted callers see only their brands' and locations' assets. */
  list(
    organizationId: string,
    access: AccessFilter,
    page: ContentPageRequest,
  ): Promise<ContentPage<MediaAsset>>;
  updateAlt(organizationId: string, id: string, alt: string | null): Promise<MediaAsset | null>;
  delete(organizationId: string, id: string): Promise<void>;
}

/** Binary storage for media (compatible with @orven/storage adapters). */
export interface MediaStore {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
  /** Public URL (or path) under which the file is served. */
  url(key: string): string;
}
