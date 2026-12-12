import {
  ConflictError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  generateId,
  organizationScope,
  toValidationIssues,
  type ResourceScope,
  type ValidationIssue,
} from '@orven/core';
import { assertTenantContext, isPermission, type TenantContext } from '@orven/permissions';
import { z } from 'zod';
import type { FieldDefinition } from '../engine/definitions.js';
import type { ContentReference } from '../engine/fields.js';
import type { JsonObject, JsonValue } from '../engine/json.js';
import type { BlockInstance, SchemaRegistry } from '../engine/registry.js';
import { localeCodeSchema } from '../localization.js';
import { publicationStatusSchema } from '../publication.js';
import type {
  ContentEntry,
  ContentEntryRepository,
  ContentEntryVersion,
  ContentPage,
  MediaAsset,
  MediaRepository,
  MediaStore,
  ReferenceResolver,
  ResolveMode,
  ScopeResolver,
  ScopeWriteGuard,
} from './ports.js';

const uuid = z.uuid();
const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and dashes');

export const createEntryInputSchema = z.strictObject({
  contentType: z.string().min(1).max(64),
  locale: localeCodeSchema,
  title: z.string().trim().min(1).max(300),
  slug: slugSchema.nullable().optional(),
  template: z.string().max(64).nullable().optional(),
  brandId: uuid.nullable().optional(),
  locationId: uuid.nullable().optional(),
  /** Create a translation of an existing document. */
  documentId: uuid.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type CreateEntryInput = z.input<typeof createEntryInputSchema>;

export const updateEntryInputSchema = z.strictObject({
  /** Revision the change is based on (optimistic concurrency). */
  revision: z.int().min(1),
  title: z.string().trim().min(1).max(300).optional(),
  slug: slugSchema.nullable().optional(),
  template: z.string().max(64).nullable().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateEntryInput = z.input<typeof updateEntryInputSchema>;

export const entryListQuerySchema = z.object({
  contentType: z.string().min(1).max(64),
  locale: localeCodeSchema.optional(),
  status: publicationStatusSchema.optional(),
  brandId: uuid.optional(),
  locationId: uuid.optional(),
  documentId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: uuid.optional(),
});
export type EntryListQuery = z.input<typeof entryListQuerySchema>;

/** References resolved for delivery, grouped by target and id. */
export type IncludedReferences = Record<string, Record<string, JsonObject>>;

export interface ResolvedContent {
  entry: {
    id: string;
    documentId: string;
    contentType: string;
    locale: string;
    title: string;
    slug: string | null;
    template: string | null;
    layout: JsonObject;
    brandId: string | null;
    locationId: string | null;
    revision: number;
    status: ContentEntry['status'];
    publishedAt: string | null;
    updatedAt: string;
  };
  data: JsonObject;
  /** Referenced records (dishes, locations, media, …) keyed by target and id. */
  included: IncludedReferences;
  /** Blocks dropped because their type is no longer registered. */
  unavailableBlocks: { zone: string; id: string; type: string }[];
}

export interface ContentServiceDependencies {
  registry: SchemaRegistry;
  entries: ContentEntryRepository;
  resolvers: readonly ReferenceResolver[];
  resolveScope: ScopeResolver;
  /** Refuses new entries and media in scopes that take none (e.g. archived ones). */
  assertScopeWritable?: ScopeWriteGuard | undefined;
  media?: { repository: MediaRepository; store: MediaStore } | undefined;
  clock?: () => Date;
}

export const MEDIA_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  /** Raster images and PDFs only. SVG is excluded: it can carry scripts. */
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'application/pdf',
  ],
} as const;

function parse<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ValidationError(`Invalid ${what}`, toValidationIssues(result.error.issues));
  }
  return result.data;
}

function parseId(id: string, resource: string): string {
  if (!uuid.safeParse(id).success) throw new NotFoundError(resource, id);
  return id;
}

function scopeOfEntry(
  entry: Pick<ContentEntry, 'organizationId' | 'brandId' | 'locationId'>,
): ResourceScope {
  if (entry.locationId !== null && entry.brandId !== null) {
    return {
      level: 'location',
      organizationId: entry.organizationId,
      brandId: entry.brandId,
      locationId: entry.locationId,
    };
  }
  if (entry.brandId !== null) {
    return { level: 'brand', organizationId: entry.organizationId, brandId: entry.brandId };
  }
  return organizationScope(entry.organizationId);
}

/** The scope an asset belongs to, for permission checks. */
function scopeOfMedia(asset: Pick<MediaAsset, 'organizationId' | 'brandId' | 'locationId'>) {
  return scopeOfEntry(asset);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** A copy of `object` without `key`. */
function withoutKey(object: JsonObject, key: string): JsonObject {
  return Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Server-side field flags, applied to client data before validation:
 *
 * - `readOnly`: clients cannot set or change the value. On create it is the
 *   field's `defaultValue`; afterwards the stored value is kept. Sending the
 *   current value is allowed, a different one is a validation issue.
 * - `hidden`: the editor does not show the field, so a client that omits it
 *   keeps the stored value instead of erasing it. Clients may still write it.
 *
 * Applies to top-level fields, fields of groups and non-repeatable components
 * (matched by path), and the fields of blocks in dynamic zones (matched by
 * block id; a new block or container is treated like a create). Fields inside
 * arrays and repeatable components are not covered: their items have no
 * stable identity.
 */
function applyFieldFlags(
  fields: readonly FieldDefinition[],
  before: JsonObject | undefined,
  input: JsonObject,
  path: readonly (string | number)[],
  issues: ValidationIssue[],
  registry: SchemaRegistry,
): JsonObject {
  let output: JsonObject = { ...input };
  for (const field of fields) {
    const name = field.name;
    const sent = Object.hasOwn(input, name);
    const stored = before ? before[name] : undefined;
    if (field.readOnly === true) {
      const expected = before ? stored : field.defaultValue;
      if (sent && !sameJson(input[name], expected)) {
        issues.push({ path: [...path, name], message: 'Read-only field' });
      }
      if (expected === undefined) output = withoutKey(output, name);
      else output[name] = expected;
      continue;
    }
    if (field.hidden === true && !sent && before && Object.hasOwn(before, name)) {
      output[name] = stored as JsonValue;
      continue;
    }
    // Single nested objects (groups, non-repeatable components) have a fixed
    // path, so their fields follow the same rules. A container that did not
    // exist before counts as a create. Arrays and repeatable components have
    // no stable item identity, so flags inside them are not enforced.
    const nestedFields =
      field.type === 'group'
        ? (field.fields as FieldDefinition[] | undefined)
        : field.type === 'component' && field.repeatable !== true
          ? registry.getComponent(field.component as string)?.fields
          : undefined;
    if (nestedFields && isJsonObject(output[name])) {
      output[name] = applyFieldFlags(
        nestedFields,
        before ? (isJsonObject(stored) ? stored : undefined) : undefined,
        output[name],
        [...path, name],
        issues,
        registry,
      );
      continue;
    }
    if (field.type === 'dynamicZone' && Array.isArray(output[name])) {
      const previous = new Map(
        (Array.isArray(stored) ? stored : [])
          .filter(isJsonObject)
          .map((block) => [block.id, block] as const),
      );
      output[name] = (output[name] as unknown[]).map((block, index) => {
        if (!isJsonObject(block) || typeof block.type !== 'string' || !isJsonObject(block.data)) {
          return block as JsonValue;
        }
        const definition = registry.getBlock(block.type);
        if (!definition) return block;
        const old = previous.get(block.id);
        const oldData = old?.type === block.type && isJsonObject(old.data) ? old.data : undefined;
        return {
          ...block,
          data: applyFieldFlags(
            definition.fields,
            oldData,
            block.data,
            [...path, name, index, 'data'],
            issues,
            registry,
          ),
        };
      });
    }
  }
  return output;
}

/** Top-level fields whose value is shared by all locale variants of a document. */
function sharedFields(fields: readonly FieldDefinition[]): FieldDefinition[] {
  return fields.filter((field) => field.localized === false);
}

/** Field-level access: changed values of fields with `access.update` need that permission. */
function restrictedFieldChanges(
  fields: readonly FieldDefinition[],
  before: JsonObject | undefined,
  after: JsonObject,
): string[] {
  const permissions: string[] = [];
  for (const field of fields) {
    if (field.access && !sameJson(before?.[field.name], after[field.name])) {
      permissions.push(field.access.update);
    }
  }
  return permissions;
}

/**
 * Creates the content use cases. Every tenant operation starts with
 * `assertTenantContext`, derives the organization from the verified context
 * and checks the permission at the entry's scope (organization, brand or
 * location) before touching data.
 */
export function createContentService(deps: ContentServiceDependencies) {
  const { registry, entries } = deps;
  const now = deps.clock ?? (() => new Date());
  const resolvers = new Map(deps.resolvers.map((resolver) => [resolver.target, resolver]));

  /**
   * Resolves client-supplied brand/location ids to a scope inside the caller's
   * organization (404 for ids of other organizations or mismatched pairs).
   */
  const verifiedScope = async (
    tenant: TenantContext,
    brandId: string | null | undefined,
    locationId: string | null | undefined,
  ): Promise<ResourceScope> => {
    const requestedBrand = brandId ?? null;
    const requestedLocation = locationId ?? null;
    const scope = await deps.resolveScope(tenant.organizationId, {
      brandId: requestedBrand,
      locationId: requestedLocation,
    });
    // Defence in depth: the verified scope must match the requested ids exactly.
    if (
      scope.organizationId !== tenant.organizationId ||
      (scope.level === 'organization' ? null : scope.brandId) !== requestedBrand ||
      (scope.level === 'location' ? scope.locationId : null) !== requestedLocation
    ) {
      throw new NotFoundError(
        requestedLocation ? 'Location' : 'Brand',
        requestedLocation ?? requestedBrand ?? '',
      );
    }
    return scope;
  };

  /** Loads an asset inside the organization; assets outside the caller's read scope look missing. */
  const loadMedia = async (tenant: TenantContext, id: string): Promise<MediaAsset> => {
    const asset = await requireMedia().repository.findById(
      tenant.organizationId,
      parseId(id, 'Media'),
    );
    if (!asset || !tenant.can('media:read', scopeOfMedia(asset))) {
      throw new NotFoundError('Media', id);
    }
    return asset;
  };

  const loadEntry = async (tenant: TenantContext, id: string): Promise<ContentEntry> => {
    const entry = await entries.findById(tenant.organizationId, parseId(id, 'Content entry'));
    // Entries outside the caller's visible scope look like missing entries.
    if (!entry || !tenant.can('content:read', scopeOfEntry(entry))) {
      throw new NotFoundError('Content entry', id);
    }
    return entry;
  };

  const requirePermission = (tenant: TenantContext, permission: string, scope: ResourceScope) => {
    if (!isPermission(permission))
      throw new InvalidStateError(`Unknown permission "${permission}"`);
    tenant.require(permission, scope);
  };

  /** Block- and field-level permissions for a change from `before` to `after`. */
  const checkFineGrainedAccess = (
    tenant: TenantContext,
    contentType: string,
    scope: ResourceScope,
    before: JsonObject | undefined,
    after: JsonObject,
  ) => {
    const definition = registry.getContentType(contentType);
    const needed = new Set(restrictedFieldChanges(definition.fields, before, after));
    for (const field of definition.fields) {
      if (field.type !== 'dynamicZone') continue;
      const previous = new Map(
        ((before?.[field.name] as BlockInstance[] | undefined) ?? []).map((block) => [
          block.id,
          block,
        ]),
      );
      const current = (after[field.name] as unknown as BlockInstance[] | undefined) ?? [];
      // A block counts as kept only if its id AND type survive. Changing the
      // type under the same id removes the old block and adds a new one, so
      // both blocks' permissions apply (otherwise a restricted block could be
      // replaced without the permission it requires).
      const kept = new Set(
        current
          .filter((block) => previous.get(block.id)?.type === block.type)
          .map((block) => block.id),
      );
      for (const block of current) {
        const blockDefinition = registry.getBlock(block.type);
        if (!blockDefinition) continue;
        const old = kept.has(block.id) ? previous.get(block.id) : undefined;
        if (blockDefinition.permission && !sameJson(old, block))
          needed.add(blockDefinition.permission);
        for (const permission of restrictedFieldChanges(
          blockDefinition.fields,
          old?.data,
          block.data,
        )) {
          needed.add(permission);
        }
      }
      for (const [id, old] of previous) {
        if (kept.has(id)) continue;
        // Removed (or retyped) block: its permission and its restricted fields apply.
        const oldDefinition = registry.getBlock(old.type);
        if (!oldDefinition) continue;
        if (oldDefinition.permission) needed.add(oldDefinition.permission);
        for (const permission of restrictedFieldChanges(oldDefinition.fields, old.data, {})) {
          needed.add(permission);
        }
      }
    }
    for (const permission of needed) requirePermission(tenant, permission, scope);
  };

  /**
   * Copies changed non-localized (`localized: false`) field values from an
   * updated entry into the drafts of its other locale variants. Translations
   * share the entry's scope, so the caller's `content:update` check covers
   * them. Each variant gets its own revision; this is not one transaction.
   */
  const syncSharedFields = async (
    tenant: TenantContext,
    entry: ContentEntry,
    before: JsonObject,
  ) => {
    const contentType = registry.getContentType(entry.contentType);
    const changed = sharedFields(contentType.fields).filter(
      (field) => !sameJson(before[field.name], entry.data[field.name]),
    );
    if (changed.length === 0 || !contentType.localized) return;
    const page = await entries.list(
      tenant.organizationId,
      { contentType: entry.contentType, documentId: entry.documentId },
      {},
      { limit: 100 },
    );
    for (const sibling of page.items) {
      if (sibling.id === entry.id || sibling.status === 'archived') continue;
      let data: JsonObject = { ...sibling.data };
      for (const field of changed) {
        const value = entry.data[field.name];
        if (value === undefined) data = withoutKey(data, field.name);
        else data[field.name] = value;
      }
      if (sameJson(data, sibling.data)) continue;
      const result = registry.assertValidEntry(sibling.contentType, data, {
        mode: 'draft',
        template: sibling.template,
      });
      await entries.update(
        {
          ...sibling,
          data: result.data,
          schemaVersion: contentType.version,
          revision: sibling.revision + 1,
          updatedBy: tenant.userId,
          updatedAt: now(),
        },
        sibling.revision,
        result.references,
      );
    }
  };

  const groupReferences = (references: readonly ContentReference[]) => {
    const byTarget = new Map<string, Set<string>>();
    for (const reference of references) {
      const ids = byTarget.get(reference.target) ?? new Set<string>();
      ids.add(reference.id);
      byTarget.set(reference.target, ids);
    }
    return byTarget;
  };

  const resolveAll = async (
    organizationId: string,
    references: readonly ContentReference[],
    mode: ResolveMode,
    tenant: TenantContext | undefined,
    locale: string | undefined,
  ): Promise<IncludedReferences> => {
    const included: IncludedReferences = {};
    for (const [target, ids] of groupReferences(references)) {
      const resolver = resolvers.get(target);
      if (!resolver) continue;
      const resolved = await resolver.resolve({
        organizationId,
        ids: [...ids],
        mode,
        tenant,
        locale,
      });
      included[target] = Object.fromEntries(resolved);
    }
    return included;
  };

  /**
   * References that `stored` data does not already contain (CNT-04). A reference is the same when
   * target, id and the allowed content types match, so moving an id into a field with a stricter
   * content-type rule counts as new. Unchanged references were checked when they were added; a
   * referenced dish or entry that was deleted since is still refused by the repository's locks
   * (D7), and media delete refuses referenced assets.
   */
  const newReferences = (
    references: readonly ContentReference[],
    stored: readonly ContentReference[],
  ): ContentReference[] => {
    const key = (reference: ContentReference) =>
      JSON.stringify([
        reference.target,
        reference.id,
        reference.contentTypes ? [...reference.contentTypes].sort() : null,
      ]);
    const known = new Set(stored.map(key));
    return references.filter((reference) => !known.has(key(reference)));
  };

  /** Every reference must exist in the organization and be visible to the editor. */
  const assertReferencesExist = async (
    tenant: TenantContext,
    references: readonly ContentReference[],
    locale: string,
  ) => {
    const included = await resolveAll(tenant.organizationId, references, 'draft', tenant, locale);
    const issues: ValidationIssue[] = [];
    for (const reference of references) {
      if (!resolvers.has(reference.target)) {
        issues.push({
          path: reference.path,
          message: `No resolver for "${reference.target}" references`,
        });
        continue;
      }
      const record = included[reference.target]?.[reference.id];
      if (!record) {
        issues.push({ path: reference.path, message: `Referenced ${reference.target} not found` });
      } else if (
        reference.contentTypes &&
        !reference.contentTypes.includes(
          typeof record.contentType === 'string' ? record.contentType : '',
        )
      ) {
        issues.push({
          path: reference.path,
          message: 'Referenced entry has a content type that is not allowed',
        });
      }
    }
    if (issues.length > 0) throw new ValidationError('Invalid references', issues);
  };

  /**
   * Checks the references that `stored` does not contain like new ones (CNT-04). Known entry
   * references are still held to their field's current content-type rule, which a schema change
   * may have narrowed; that check reads the referenced entries in the whole organization, so it
   * reveals nothing about records outside the editor's scope beyond "not allowed here".
   */
  const assertChangedReferences = async (
    tenant: TenantContext,
    references: readonly ContentReference[],
    stored: readonly ContentReference[],
    locale: string,
  ) => {
    const added = newReferences(references, stored);
    await assertReferencesExist(tenant, added, locale);
    const addedSet = new Set(added);
    const typed = references.filter(
      (reference) =>
        !addedSet.has(reference) && reference.target === 'entry' && reference.contentTypes,
    );
    if (typed.length === 0) return;
    const records = new Map(
      (
        await entries.findByIds(tenant.organizationId, [
          ...new Set(typed.map((reference) => reference.id)),
        ])
      ).map((record) => [record.id, record]),
    );
    const issues: ValidationIssue[] = [];
    for (const reference of typed) {
      const record = records.get(reference.id);
      // A deleted entry is refused by the repository's locks (D7), not here.
      if (record && !reference.contentTypes?.includes(record.contentType)) {
        issues.push({
          path: reference.path,
          message: 'Referenced entry has a content type that is not allowed',
        });
      }
    }
    if (issues.length > 0) throw new ValidationError('Invalid references', issues);
  };

  const collectReferences = (contentType: string, data: JsonObject, template: string | null) =>
    registry.validateEntry(contentType, data, { mode: 'draft', template }).references;

  const toResolved = async (
    entry: ContentEntry,
    source: 'draft' | 'published',
    tenant: TenantContext | undefined,
  ): Promise<ResolvedContent> => {
    const published = source === 'published';
    const rawData = published ? entry.publishedData : entry.data;
    if (!rawData) throw new NotFoundError('Content entry', entry.id);
    const template = published ? entry.publishedTemplate : entry.template;
    const { data, unavailableBlocks } = registry.migrateForDelivery(entry.contentType, rawData);
    const references = collectReferences(entry.contentType, data, template);
    const included = await resolveAll(
      entry.organizationId,
      references,
      published ? 'published' : 'draft',
      tenant,
      entry.locale,
    );
    return {
      entry: {
        id: entry.id,
        documentId: entry.documentId,
        contentType: entry.contentType,
        locale: entry.locale,
        title: (published ? entry.publishedTitle : entry.title) ?? entry.title,
        slug: published ? entry.publishedSlug : entry.slug,
        template,
        layout: (template ? registry.getTemplate(template)?.layout : undefined) ?? {},
        brandId: entry.brandId,
        locationId: entry.locationId,
        revision: (published ? entry.publishedRevision : entry.revision) ?? entry.revision,
        status: entry.status,
        publishedAt: entry.publishedAt?.toISOString() ?? null,
        updatedAt: entry.updatedAt.toISOString(),
      },
      data,
      included,
      unavailableBlocks,
    };
  };

  const checkSlug = (kind: 'collection' | 'single', slug: string | null | undefined) => {
    if (kind === 'collection' && !slug) {
      throw new ValidationError('A slug is required', [{ path: ['slug'], message: 'Required' }]);
    }
    if (kind === 'single' && slug) {
      throw new ValidationError('Single types have no slug', [
        { path: ['slug'], message: 'Must be empty for single types' },
      ]);
    }
  };

  const entriesApi = {
    async create(tenant: TenantContext, input: CreateEntryInput): Promise<ContentEntry> {
      assertTenantContext(tenant);
      const parsed = parse(createEntryInputSchema, input, 'content entry');
      const contentType = registry.findContentType(parsed.contentType);
      if (!contentType) throw new NotFoundError('Content type', parsed.contentType);
      const scope = await verifiedScope(tenant, parsed.brandId, parsed.locationId);
      tenant.require('content:create', scope);
      await deps.assertScopeWritable?.(scope);
      if (!contentType.scopes.includes(scope.level)) {
        throw new ValidationError(
          `${contentType.label} entries cannot be attached to a ${scope.level}`,
          [
            {
              path: [scope.level === 'organization' ? 'brandId' : `${scope.level}Id`],
              message: 'Not allowed',
            },
          ],
        );
      }
      checkSlug(contentType.kind, parsed.slug);

      let documentId = generateId();
      let translationOf: ContentEntry | undefined;
      if (parsed.documentId) {
        // A translation joins an existing document of the same type and scope.
        const page = await entries.list(
          tenant.organizationId,
          { contentType: contentType.name, documentId: parsed.documentId },
          {},
          { limit: 1 },
        );
        const sibling = page.items[0];
        if (!sibling || !tenant.can('content:read', scopeOfEntry(sibling))) {
          throw new NotFoundError('Document', parsed.documentId);
        }
        if (
          sibling.brandId !== (parsed.brandId ?? null) ||
          sibling.locationId !== (parsed.locationId ?? null)
        ) {
          throw new ValidationError('Translations share the scope of their document', [
            { path: ['documentId'], message: 'Different brand or location' },
          ]);
        }
        documentId = parsed.documentId;
        translationOf = sibling;
      }

      const template = parsed.template ?? contentType.templates[0] ?? null;
      const flagIssues: ValidationIssue[] = [];
      let rawData = applyFieldFlags(
        contentType.fields,
        undefined,
        (parsed.data as JsonObject | undefined) ??
          registry.createDefaults(contentType.name, template),
        [],
        flagIssues,
        registry,
      );
      if (flagIssues.length > 0) {
        throw new ValidationError(`Invalid ${contentType.name} content`, flagIssues);
      }
      if (translationOf) {
        // Non-localized fields are shared by the document: a new translation takes them over.
        for (const field of sharedFields(contentType.fields)) {
          if (Object.hasOwn(translationOf.data, field.name)) {
            rawData[field.name] = translationOf.data[field.name] as JsonValue;
          } else {
            rawData = withoutKey(rawData, field.name);
          }
        }
      }
      const result = registry.assertValidEntry(contentType.name, rawData, {
        mode: 'draft',
        template,
      });
      checkFineGrainedAccess(tenant, contentType.name, scope, undefined, result.data);
      await assertReferencesExist(tenant, result.references, parsed.locale);

      const timestamp = now();
      return entries.create(
        {
          id: generateId(),
          organizationId: tenant.organizationId,
          brandId: parsed.brandId ?? null,
          locationId: parsed.locationId ?? null,
          contentType: contentType.name,
          documentId,
          locale: parsed.locale,
          template,
          title: parsed.title,
          slug: parsed.slug ?? null,
          data: result.data,
          schemaVersion: contentType.version,
          revision: 1,
          status: 'draft',
          publishedData: null,
          publishedTitle: null,
          publishedSlug: null,
          publishedTemplate: null,
          publishedRevision: null,
          publishedAt: null,
          createdBy: tenant.userId,
          updatedBy: tenant.userId,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        result.references,
      );
    },

    async list(tenant: TenantContext, query: EntryListQuery): Promise<ContentPage<ContentEntry>> {
      assertTenantContext(tenant);
      const parsed = parse(entryListQuerySchema, query, 'entry query');
      if (!registry.findContentType(parsed.contentType)) {
        throw new NotFoundError('Content type', parsed.contentType);
      }
      const access = tenant.accessFilter('content:read');
      return entries.list(
        tenant.organizationId,
        {
          contentType: parsed.contentType,
          locale: parsed.locale,
          status: parsed.status,
          brandId: parsed.brandId,
          locationId: parsed.locationId,
          documentId: parsed.documentId,
        },
        access,
        { limit: parsed.limit, cursor: parsed.cursor },
      );
    },

    async get(tenant: TenantContext, id: string): Promise<ContentEntry> {
      assertTenantContext(tenant);
      return loadEntry(tenant, id);
    },

    async update(
      tenant: TenantContext,
      id: string,
      input: UpdateEntryInput,
    ): Promise<ContentEntry> {
      assertTenantContext(tenant);
      const parsed = parse(updateEntryInputSchema, input, 'content entry update');
      const entry = await loadEntry(tenant, id);
      const scope = scopeOfEntry(entry);
      tenant.require('content:update', scope);
      if (entry.status === 'archived')
        throw new InvalidStateError('Archived entries cannot be edited');
      if (parsed.revision !== entry.revision) {
        throw new ConflictError('The entry was changed by someone else; reload and retry', {
          reason: 'stale_revision',
          details: { currentRevision: entry.revision },
        });
      }
      const contentType = registry.getContentType(entry.contentType);
      const slug = parsed.slug === undefined ? entry.slug : parsed.slug;
      checkSlug(contentType.kind, slug);
      const template = parsed.template === undefined ? entry.template : parsed.template;
      const flagIssues: ValidationIssue[] = [];
      const rawData = parsed.data
        ? applyFieldFlags(
            contentType.fields,
            entry.data,
            parsed.data as JsonObject,
            [],
            flagIssues,
            registry,
          )
        : entry.data;
      if (flagIssues.length > 0) {
        throw new ValidationError(`Invalid ${entry.contentType} content`, flagIssues);
      }
      const result = registry.assertValidEntry(entry.contentType, rawData, {
        mode: 'draft',
        template,
      });
      checkFineGrainedAccess(tenant, entry.contentType, scope, entry.data, result.data);
      await assertChangedReferences(
        tenant,
        result.references,
        collectReferences(entry.contentType, entry.data, entry.template),
        entry.locale,
      );
      const updated = await entries.update(
        {
          ...entry,
          title: parsed.title ?? entry.title,
          slug,
          template,
          data: result.data,
          schemaVersion: contentType.version,
          revision: entry.revision + 1,
          updatedBy: tenant.userId,
          updatedAt: now(),
        },
        entry.revision,
        result.references,
      );
      await syncSharedFields(tenant, updated, entry.data);
      return updated;
    },

    /** Validates the draft strictly and makes it the delivered version. */
    async publish(tenant: TenantContext, id: string, options: { revision?: number } = {}) {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      const scope = scopeOfEntry(entry);
      tenant.require('content:publish', scope);
      if (entry.status === 'archived')
        throw new InvalidStateError('Restore the entry before publishing');
      if (options.revision !== undefined && options.revision !== entry.revision) {
        throw new ConflictError('The entry was changed by someone else; reload and retry', {
          reason: 'stale_revision',
          details: { currentRevision: entry.revision },
        });
      }
      // Publishing an unchanged, already published revision is a no-op.
      if (entry.status === 'published' && entry.publishedRevision === entry.revision) return entry;
      const result = registry.assertValidEntry(entry.contentType, entry.data, {
        mode: 'publish',
        template: entry.template,
      });
      // Only references that are not live yet are checked: the publisher is not blocked by what
      // already is (CNT-04).
      await assertChangedReferences(
        tenant,
        result.references,
        entry.publishedData === null
          ? []
          : collectReferences(entry.contentType, entry.publishedData, entry.publishedTemplate),
        entry.locale,
      );
      const timestamp = now();
      // Publishing is a write like any other: it advances the revision, in the same
      // compare-and-set statement (and transaction) that stores the version (DB-01).
      // A save or publish still based on `entry.revision` then fails with 409
      // instead of overwriting the publication with stale columns.
      const revision = entry.revision + 1;
      const version: ContentEntryVersion = {
        id: generateId(),
        organizationId: entry.organizationId,
        entryId: entry.id,
        revision,
        schemaVersion: entry.schemaVersion,
        template: entry.template,
        title: entry.title,
        slug: entry.slug,
        data: result.data,
        publishedBy: tenant.userId,
        publishedAt: timestamp,
      };
      return entries.publish(
        {
          ...entry,
          data: result.data,
          status: 'published',
          publishedData: result.data,
          publishedTitle: entry.title,
          publishedSlug: entry.slug,
          publishedTemplate: entry.template,
          revision,
          publishedRevision: revision,
          publishedAt: timestamp,
          updatedBy: tenant.userId,
          updatedAt: timestamp,
        },
        version,
        entry.revision,
        result.references,
      );
    },

    /** Stops delivery; the draft and the version history are kept. */
    async unpublish(tenant: TenantContext, id: string): Promise<ContentEntry> {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      tenant.require('content:publish', scopeOfEntry(entry));
      if (entry.status !== 'published') throw new InvalidStateError('The entry is not published');
      return entries.update(
        {
          ...entry,
          status: 'draft',
          publishedData: null,
          publishedTitle: null,
          publishedSlug: null,
          publishedTemplate: null,
          publishedRevision: null,
          revision: entry.revision + 1,
          updatedBy: tenant.userId,
          updatedAt: now(),
        },
        entry.revision,
      );
    },

    async delete(tenant: TenantContext, id: string): Promise<void> {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      tenant.require('content:delete', scopeOfEntry(entry));
      // Deleting a published entry takes it offline, which is a publishing decision.
      if (entry.publishedData !== null) tenant.require('content:publish', scopeOfEntry(entry));
      // D7: refused with 409 while other entries reference it (no cascade);
      // the repository checks and deletes atomically.
      await entries.delete(tenant.organizationId, entry.id);
    },

    async versions(tenant: TenantContext, id: string): Promise<ContentEntryVersion[]> {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      return entries.listVersions(tenant.organizationId, entry.id);
    },

    /** Copies a published version back into the draft (publish it to go live). */
    async restoreVersion(
      tenant: TenantContext,
      id: string,
      revision: number,
    ): Promise<ContentEntry> {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      const scope = scopeOfEntry(entry);
      tenant.require('content:update', scope);
      if (entry.status === 'archived')
        throw new InvalidStateError('Archived entries cannot be edited');
      const version = (await entries.listVersions(tenant.organizationId, entry.id)).find(
        (candidate) => candidate.revision === revision,
      );
      if (!version) throw new NotFoundError('Version', String(revision));
      const result = registry.assertValidEntry(entry.contentType, version.data, {
        mode: 'draft',
        template: version.template,
      });
      checkFineGrainedAccess(tenant, entry.contentType, scope, entry.data, result.data);
      await assertChangedReferences(
        tenant,
        result.references,
        collectReferences(entry.contentType, entry.data, entry.template),
        entry.locale,
      );
      return entries.update(
        {
          ...entry,
          title: version.title,
          slug: version.slug,
          template: version.template,
          data: result.data,
          schemaVersion: registry.getContentType(entry.contentType).version,
          revision: entry.revision + 1,
          updatedBy: tenant.userId,
          updatedAt: now(),
        },
        entry.revision,
        result.references,
      );
    },

    /** The current draft with resolved references, for authenticated preview. */
    async preview(tenant: TenantContext, id: string): Promise<ResolvedContent> {
      assertTenantContext(tenant);
      const entry = await loadEntry(tenant, id);
      return toResolved(entry, 'draft', tenant);
    },
  };

  /**
   * Public delivery of published content. Only published snapshots and
   * publicly visible references (e.g. published dishes) are returned.
   */
  const delivery = {
    async get(
      organizationId: string,
      lookup: {
        contentType: string;
        locale: string;
        slug?: string | null;
        brandId?: string | null;
        locationId?: string | null;
      },
    ): Promise<ResolvedContent> {
      const contentType = registry.findContentType(lookup.contentType);
      if (!contentType) throw new NotFoundError('Content type', lookup.contentType);
      parse(localeCodeSchema, lookup.locale, 'locale');
      const slug = contentType.kind === 'single' ? null : (lookup.slug ?? null);
      if (contentType.kind === 'collection' && slug === null)
        throw new NotFoundError('Content entry');
      const entry = await entries.findPublished(organizationId, {
        contentType: contentType.name,
        locale: lookup.locale,
        slug,
        brandId: lookup.brandId ?? null,
        locationId: lookup.locationId ?? null,
      });
      if (entry?.status !== 'published') {
        throw new NotFoundError('Content entry', slug ?? contentType.name);
      }
      return toResolved(entry, 'published', undefined);
    },

    async list(
      organizationId: string,
      query: {
        contentType: string;
        locale: string;
        brandId?: string | null;
        locationId?: string | null;
        limit?: number;
        cursor?: string | undefined;
      },
    ) {
      const contentType = registry.findContentType(query.contentType);
      if (!contentType) throw new NotFoundError('Content type', query.contentType);
      parse(localeCodeSchema, query.locale, 'locale');
      const page = await entries.listPublished(
        organizationId,
        {
          contentType: contentType.name,
          locale: query.locale,
          brandId: query.brandId ?? null,
          locationId: query.locationId ?? null,
        },
        { limit: Math.min(query.limit ?? 50, 200), cursor: query.cursor },
      );
      return {
        items: page.items.map((entry) => ({
          id: entry.id,
          documentId: entry.documentId,
          contentType: entry.contentType,
          locale: entry.locale,
          title: entry.publishedTitle ?? entry.title,
          slug: entry.publishedSlug,
          publishedAt: entry.publishedAt?.toISOString() ?? null,
        })),
        nextCursor: page.nextCursor,
      };
    },
  };

  const mediaApi = {
    async upload(
      tenant: TenantContext,
      file: {
        fileName: string;
        contentType: string;
        data: Uint8Array;
        alt?: string | null;
        /** Owning brand; omit both ids for an organization-wide asset. */
        brandId?: string | null;
        /** Owning location (requires its brand). */
        locationId?: string | null;
      },
    ): Promise<MediaAsset> {
      assertTenantContext(tenant);
      const media = requireMedia();
      const ids = parse(
        z.object({ brandId: uuid.nullable().optional(), locationId: uuid.nullable().optional() }),
        { brandId: file.brandId, locationId: file.locationId },
        'media scope',
      );
      const scope = await verifiedScope(tenant, ids.brandId, ids.locationId);
      tenant.require('media:write', scope);
      await deps.assertScopeWritable?.(scope);
      if (!(MEDIA_LIMITS.contentTypes as readonly string[]).includes(file.contentType)) {
        throw new ValidationError('Unsupported file type', [
          { path: ['file'], message: `Allowed: ${MEDIA_LIMITS.contentTypes.join(', ')}` },
        ]);
      }
      if (file.data.byteLength === 0 || file.data.byteLength > MEDIA_LIMITS.maxBytes) {
        throw new ValidationError('Invalid file size', [
          { path: ['file'], message: `1 byte to ${String(MEDIA_LIMITS.maxBytes)} bytes` },
        ]);
      }
      if (!matchesSignature(file.contentType, file.data)) {
        throw new ValidationError('File content does not match its type', [
          { path: ['file'], message: 'Content does not match the declared type' },
        ]);
      }
      const fileName = parse(
        z
          .string()
          .trim()
          .min(1)
          .max(255)
          .regex(/^[^/\\\0]+$/),
        file.fileName,
        'file name',
      );
      const alt = parse(z.string().max(300).nullable().optional(), file.alt, 'alt text') ?? null;
      const id = generateId();
      // Unguessable key: tenant id + asset id; the original name is metadata only.
      const extension = EXTENSIONS[file.contentType] ?? 'bin';
      const storageKey = `media/${tenant.organizationId}/${id}.${extension}`;
      await media.store.put(storageKey, file.data, file.contentType);
      try {
        return await media.repository.create({
          id,
          organizationId: tenant.organizationId,
          brandId: scope.level === 'organization' ? null : scope.brandId,
          locationId: scope.level === 'location' ? scope.locationId : null,
          storageKey,
          fileName,
          contentType: file.contentType,
          sizeBytes: file.data.byteLength,
          alt,
          createdBy: tenant.userId,
          createdAt: now(),
        });
      } catch (error) {
        await media.store.delete(storageKey).catch(() => undefined);
        throw error;
      }
    },
    async list(tenant: TenantContext, page: { limit?: number; cursor?: string | undefined } = {}) {
      assertTenantContext(tenant);
      // Forbidden without media:read anywhere; otherwise limited to the visible scopes.
      const access = tenant.accessFilter('media:read');
      return requireMedia().repository.list(tenant.organizationId, access, {
        limit: Math.min(page.limit ?? 50, 200),
        cursor: page.cursor,
      });
    },
    async get(tenant: TenantContext, id: string) {
      assertTenantContext(tenant);
      return loadMedia(tenant, id);
    },
    async updateAlt(tenant: TenantContext, id: string, alt: string | null) {
      assertTenantContext(tenant);
      const parsed = parse(z.string().max(300).nullable(), alt, 'alt text');
      const existing = await loadMedia(tenant, id);
      tenant.require('media:write', scopeOfMedia(existing));
      const asset = await requireMedia().repository.updateAlt(
        tenant.organizationId,
        existing.id,
        parsed,
      );
      if (!asset) throw new NotFoundError('Media', id);
      return asset;
    },
    async delete(tenant: TenantContext, id: string): Promise<void> {
      assertTenantContext(tenant);
      const media = requireMedia();
      const asset = await loadMedia(tenant, id);
      tenant.require('media:write', scopeOfMedia(asset));
      // Deleting a file that content still shows would silently break pages
      // (including published ones, which the caller may not be allowed to change).
      if (await entries.referencesId(tenant.organizationId, asset.id)) {
        throw new ConflictError('This file is used by content; remove it from the content first', {
          reason: 'media_in_use',
        });
      }
      await media.repository.delete(tenant.organizationId, asset.id);
      await media.store.delete(asset.storageKey);
    },
    url(asset: Pick<MediaAsset, 'storageKey'>): string {
      return requireMedia().store.url(asset.storageKey);
    },
  };

  function requireMedia() {
    if (!deps.media) throw new InvalidStateError('Media storage is not configured');
    return deps.media;
  }

  return {
    registry,
    /** Serializable schema description for editors and SDKs. */
    schema: () => registry.describe(),
    entries: entriesApi,
    delivery,
    media: mediaApi,
  };
}

export type ContentService = ReturnType<typeof createContentService>;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'application/pdf': 'pdf',
};

/** Checks magic bytes so a renamed HTML/SVG file cannot be stored as an image. */
export function matchesSignature(contentType: string, data: Uint8Array): boolean {
  const startsWith = (bytes: number[], offset = 0) =>
    bytes.every((byte, index) => data[offset + index] === byte);
  switch (contentType) {
    case 'image/jpeg':
      return startsWith([0xff, 0xd8, 0xff]);
    case 'image/png':
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/gif':
      return startsWith([0x47, 0x49, 0x46, 0x38]);
    case 'image/webp':
      return startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8);
    case 'image/avif':
      return startsWith([0x66, 0x74, 0x79, 0x70], 4);
    case 'application/pdf':
      return startsWith([0x25, 0x50, 0x44, 0x46]);
    default:
      return false;
  }
}

/** Builds the media and entry resolvers backed by content repositories. */
export function createContentReferenceResolvers(deps: {
  entries: ContentEntryRepository;
  media?: { repository: MediaRepository; store: MediaStore } | undefined;
}): ReferenceResolver[] {
  const resolvers: ReferenceResolver[] = [
    {
      target: 'entry',
      async resolve({ organizationId, ids, mode, tenant }) {
        const found = await deps.entries.findByIds(organizationId, ids);
        const result = new Map<string, JsonObject>();
        for (const entry of found) {
          if (mode === 'published' && entry.status !== 'published') continue;
          if (tenant && !tenant.can('content:read', scopeOfEntry(entry))) continue;
          result.set(entry.id, {
            id: entry.id,
            contentType: entry.contentType,
            locale: entry.locale,
            title: (mode === 'published' ? entry.publishedTitle : entry.title) ?? entry.title,
            slug: mode === 'published' ? entry.publishedSlug : entry.slug,
          });
        }
        return result;
      },
    },
  ];
  const media = deps.media;
  if (media) {
    resolvers.push({
      target: 'media',
      async resolve({ organizationId, ids, tenant }) {
        const found = await media.repository.findByIds(organizationId, ids);
        return new Map(
          found
            // Draft mode: only assets the editor may see (delivery resolves all of the organization's).
            .filter((asset) => !tenant || tenant.can('media:read', scopeOfMedia(asset)))
            .map((asset) => [
              asset.id,
              {
                id: asset.id,
                url: media.store.url(asset.storageKey),
                fileName: asset.fileName,
                contentType: asset.contentType,
                sizeBytes: asset.sizeBytes,
                alt: asset.alt,
              } satisfies Record<string, JsonValue>,
            ]),
        );
      },
    });
  }
  return resolvers;
}

export { scopeOfEntry };
