import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { signToken } from '@orven/auth';
import {
  PUBLICATION_STATUSES,
  type ContentEntry,
  type ContentEntryVersion,
  type ContentService,
  type MediaAsset,
} from '@orven/content';
import { ValidationError } from '@orven/core';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses } from '../problem.js';
import { OrganizationParams } from '../schemas.js';
import {
  createDeprecatedPublishSignal,
  deprecationHeader,
  jsonBody,
  jsonResponse,
  security,
  tenantOf,
} from './helpers.js';

const tags = ['Content'];
const JsonObject = z.record(z.string(), z.unknown());

const Entry = z
  .object({
    id: z.string(),
    organizationId: z.string(),
    brandId: z.string().nullable(),
    locationId: z.string().nullable(),
    contentType: z.string(),
    documentId: z.string(),
    locale: z.string(),
    template: z.string().nullable(),
    title: z.string(),
    slug: z.string().nullable(),
    data: JsonObject.describe('Draft data, validated against the content type schema'),
    schemaVersion: z.int(),
    revision: z.int(),
    status: z.enum(PUBLICATION_STATUSES),
    publishedRevision: z.int().nullable(),
    publishedSlug: z
      .string()
      .nullable()
      .describe('Slug used by public delivery; changes only when the entry is published'),
    publishedAt: z.string().nullable(),
    hasUnpublishedChanges: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'ContentEntry' });

const EntrySummary = Entry.omit({ data: true }).meta({ id: 'ContentEntrySummary' });

const EntryPage = z
  .object({ data: z.array(EntrySummary), nextCursor: z.string().nullable() })
  .meta({ id: 'ContentEntryPage' });

const Version = z
  .object({
    id: z.string(),
    revision: z.int(),
    schemaVersion: z.int(),
    template: z.string().nullable(),
    title: z.string(),
    slug: z.string().nullable(),
    publishedBy: z.string().nullable(),
    publishedAt: z.string(),
  })
  .meta({ id: 'ContentVersion' });

export const ResolvedContentSchema = z
  .object({
    entry: z.object({
      id: z.string(),
      documentId: z.string(),
      contentType: z.string(),
      locale: z.string(),
      title: z.string(),
      slug: z.string().nullable(),
      template: z.string().nullable(),
      layout: JsonObject,
      brandId: z.string().nullable(),
      locationId: z.string().nullable(),
      revision: z.int(),
      status: z.enum(PUBLICATION_STATUSES),
      publishedAt: z.string().nullable(),
      updatedAt: z.string(),
    }),
    data: JsonObject,
    included: z
      .record(z.string(), z.record(z.string(), JsonObject))
      .describe('Referenced records keyed by target (dish, location, brand, media, entry) and id'),
    unavailableBlocks: z.array(z.object({ zone: z.string(), id: z.string(), type: z.string() })),
  })
  .meta({ id: 'ResolvedContent' });

const CreateEntry = z
  .object({
    contentType: z.string(),
    locale: z.string(),
    title: z.string().min(1).max(300),
    slug: z.string().nullable().optional(),
    template: z.string().nullable().optional(),
    brandId: z.uuid().nullable().optional(),
    locationId: z.uuid().nullable().optional(),
    documentId: z.uuid().optional().describe('Create a translation of this document'),
    data: JsonObject.optional().describe('Omit to start from the template defaults'),
  })
  .meta({ id: 'CreateContentEntry' });

const UpdateEntry = z
  .object({
    revision: z.int().min(1).describe('The revision the change is based on'),
    title: z.string().min(1).max(300).optional(),
    slug: z.string().nullable().optional(),
    template: z.string().nullable().optional(),
    data: JsonObject.optional(),
  })
  .meta({ id: 'UpdateContentEntry' });

const EntryQuery = z.object({
  contentType: z.string(),
  locale: z.string().optional(),
  status: z.enum(PUBLICATION_STATUSES).optional(),
  brandId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  documentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.uuid().optional(),
});

const EntryParams = OrganizationParams.extend({ entryId: z.uuid() });

const Media = z
  .object({
    id: z.string(),
    brandId: z.string().nullable().describe('Owning brand; null for organization-wide assets'),
    locationId: z.string().nullable().describe('Owning location; null unless location-scoped'),
    url: z.string(),
    fileName: z.string(),
    contentType: z.string(),
    sizeBytes: z.int(),
    alt: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'MediaAsset' });

const MediaParams = OrganizationParams.extend({ mediaId: z.uuid() });

const PreviewToken = z
  .object({ token: z.string(), url: z.string(), expiresAt: z.string() })
  .meta({ id: 'PreviewToken' });

export function toEntryDto(entry: ContentEntry) {
  return {
    id: entry.id,
    organizationId: entry.organizationId,
    brandId: entry.brandId,
    locationId: entry.locationId,
    contentType: entry.contentType,
    documentId: entry.documentId,
    locale: entry.locale,
    template: entry.template,
    title: entry.title,
    slug: entry.slug,
    data: entry.data,
    schemaVersion: entry.schemaVersion,
    revision: entry.revision,
    status: entry.status,
    publishedRevision: entry.publishedRevision,
    publishedSlug: entry.publishedSlug,
    publishedAt: entry.publishedAt?.toISOString() ?? null,
    hasUnpublishedChanges:
      entry.status === 'published' && entry.publishedRevision !== entry.revision,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

function toVersionDto(version: ContentEntryVersion) {
  return {
    id: version.id,
    revision: version.revision,
    schemaVersion: version.schemaVersion,
    template: version.template,
    title: version.title,
    slug: version.slug,
    publishedBy: version.publishedBy,
    publishedAt: version.publishedAt.toISOString(),
  };
}

const schemaRoute = createRoute({
  method: 'get',
  path: '/content/schema',
  tags,
  security,
  summary: 'Content types, blocks, components, templates and field types',
  description: 'Generated from the server-side schema registry. Clients cannot define schemas.',
  responses: { 200: jsonResponse(JsonObject.meta({ id: 'ContentSchema' }), 'Schema description') },
});

export interface ContentRouteOptions {
  content: ContentService;
  /** Secret for signing preview tokens. */
  previewSecret: string;
  previewTtlSeconds: number;
  /** Public base URL used to build preview links, e.g. https://cms.example.com */
  publicUrl: string;
}

export function contentRoutes(options: ContentRouteOptions) {
  const { content } = options;
  const deprecatedPublish = createDeprecatedPublishSignal('content');
  const toMediaDto = (asset: MediaAsset) => ({
    id: asset.id,
    brandId: asset.brandId,
    locationId: asset.locationId,
    url: content.media.url(asset),
    fileName: asset.fileName,
    contentType: asset.contentType,
    sizeBytes: asset.sizeBytes,
    alt: asset.alt,
    createdAt: asset.createdAt.toISOString(),
  });

  return new OpenAPIHono<ApiEnv>()
    .openapi(schemaRoute, (c) => {
      c.header('cache-control', 'private, max-age=60');
      return c.json(JSON.parse(JSON.stringify(content.schema())) as Record<string, unknown>, 200);
    })
    .openapi(
      createRoute({
        tags,
        security,
        method: 'get',
        path: '/organizations/{organizationId}/content/entries',
        summary: 'List content entries of one content type',
        request: { params: OrganizationParams, query: EntryQuery },
        responses: { 200: jsonResponse(EntryPage, 'Entries'), ...errorResponses },
      }),
      async (c) => {
        const page = await content.entries.list(tenantOf(c), c.req.valid('query'));
        return c.json(
          {
            data: page.items.map((entry) => {
              const { data: _data, ...summary } = toEntryDto(entry);
              return summary;
            }),
            nextCursor: page.nextCursor,
          },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/content/entries',
        summary: 'Create a draft entry',
        request: { params: OrganizationParams, body: jsonBody(CreateEntry, 'Entry') },
        responses: { 201: jsonResponse(Entry, 'Created'), ...errorResponses, ...conflictResponse },
      }),
      async (c) => {
        const entry = await content.entries.create(tenantOf(c), c.req.valid('json'));
        return c.json(toEntryDto(entry), 201);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'get',
        path: '/organizations/{organizationId}/content/entries/{entryId}',
        summary: 'Get an entry (draft data)',
        request: { params: EntryParams },
        responses: { 200: jsonResponse(Entry, 'Entry'), ...errorResponses },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        return c.json(toEntryDto(await content.entries.get(tenantOf(c), entryId)), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'patch',
        path: '/organizations/{organizationId}/content/entries/{entryId}',
        summary: 'Save the draft',
        description: 'Optimistic concurrency: send the revision you edited; 409 if it changed.',
        request: { params: EntryParams, body: jsonBody(UpdateEntry, 'Changes') },
        responses: { 200: jsonResponse(Entry, 'Saved'), ...errorResponses, ...conflictResponse },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        const entry = await content.entries.update(tenantOf(c), entryId, c.req.valid('json'));
        return c.json(toEntryDto(entry), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'delete',
        path: '/organizations/{organizationId}/content/entries/{entryId}',
        summary: 'Delete an entry and its versions',
        description:
          'Returns 409 while the draft or published data of another entry references this ' +
          'entry; remove it from that content first (nothing is cascaded).',
        request: { params: EntryParams },
        responses: { 204: { description: 'Deleted' }, ...errorResponses, ...conflictResponse },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        await content.entries.delete(tenantOf(c), entryId);
        return c.body(null, 204);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/content/entries/{entryId}/publish',
        summary: 'Publish the current draft',
        description:
          'Validates strictly (required fields, template rules, references). Send the `revision` ' +
          'you reviewed: a stale one answers 409. Publishing without `revision` is deprecated ' +
          '(the response carries a `Deprecation` header) and will be refused with 400.',
        request: {
          params: EntryParams,
          body: {
            required: false,
            content: {
              'application/json': {
                schema: z.object({
                  revision: z
                    .int()
                    .optional()
                    .describe('The draft revision being published. Will become required.'),
                }),
              },
            },
          },
        },
        responses: {
          200: { ...jsonResponse(Entry, 'Published'), headers: deprecationHeader },
          ...errorResponses,
          ...conflictResponse,
        },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        const body = (c.req.header('content-type') ?? '').includes('json')
          ? c.req.valid('json')
          : {};
        const tenant = tenantOf(c);
        const deprecated = body.revision === undefined;
        if (deprecated) deprecatedPublish.mark(c);
        const entry = await content.entries.publish(tenant, entryId, body);
        if (deprecated) deprecatedPublish.published(c, tenant.organizationId);
        return c.json(toEntryDto(entry), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/content/entries/{entryId}/unpublish',
        summary: 'Stop delivering the entry',
        request: { params: EntryParams },
        responses: {
          200: jsonResponse(Entry, 'Unpublished'),
          ...errorResponses,
          ...conflictResponse,
        },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        return c.json(toEntryDto(await content.entries.unpublish(tenantOf(c), entryId)), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'get',
        path: '/organizations/{organizationId}/content/entries/{entryId}/versions',
        summary: 'Published versions (newest first)',
        request: { params: EntryParams },
        responses: {
          200: jsonResponse(z.object({ data: z.array(Version) }), 'Versions'),
          ...errorResponses,
        },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        const versions = await content.entries.versions(tenantOf(c), entryId);
        return c.json({ data: versions.map(toVersionDto) }, 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/content/entries/{entryId}/versions/{revision}/restore',
        summary: 'Copy a published version into the draft',
        request: { params: EntryParams.extend({ revision: z.coerce.number().int().min(1) }) },
        responses: { 200: jsonResponse(Entry, 'Restored'), ...errorResponses, ...conflictResponse },
      }),
      async (c) => {
        const { entryId, revision } = c.req.valid('param');
        return c.json(
          toEntryDto(await content.entries.restoreVersion(tenantOf(c), entryId, revision)),
          200,
        );
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'get',
        path: '/organizations/{organizationId}/content/entries/{entryId}/preview',
        summary: 'Draft with resolved references (authenticated preview)',
        request: { params: EntryParams },
        responses: { 200: jsonResponse(ResolvedContentSchema, 'Preview'), ...errorResponses },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        c.header('cache-control', 'no-store');
        return c.json(await content.entries.preview(tenantOf(c), entryId), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/content/entries/{entryId}/preview-token',
        summary: 'Create a short-lived preview link for a frontend',
        description:
          'The token names the entry and the issuing user. The preview endpoint re-checks that this user still has access, so revoking a role also revokes outstanding links.',
        request: { params: EntryParams },
        responses: { 201: jsonResponse(PreviewToken, 'Token'), ...errorResponses },
      }),
      async (c) => {
        const { entryId } = c.req.valid('param');
        const tenant = tenantOf(c);
        const entry = await content.entries.get(tenant, entryId);
        const expiresAt = new Date(Date.now() + options.previewTtlSeconds * 1000);
        const token = signToken(
          { entryId: entry.id, organizationId: tenant.organizationId, userId: tenant.userId },
          expiresAt,
          { secret: options.previewSecret, purpose: 'content-preview' },
        );
        const url = `${options.publicUrl.replace(/\/$/, '')}/preview?token=${encodeURIComponent(token)}`;
        return c.json({ token, url, expiresAt: expiresAt.toISOString() }, 201);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'get',
        path: '/organizations/{organizationId}/media',
        summary: 'List media assets',
        request: {
          params: OrganizationParams,
          query: z.object({
            limit: z.coerce.number().int().min(1).max(200).optional(),
            cursor: z.uuid().optional(),
          }),
        },
        responses: {
          200: jsonResponse(
            z
              .object({ data: z.array(Media), nextCursor: z.string().nullable() })
              .meta({ id: 'MediaPage' }),
            'Media',
          ),
          ...errorResponses,
        },
      }),
      async (c) => {
        const page = await content.media.list(tenantOf(c), c.req.valid('query'));
        return c.json({ data: page.items.map(toMediaDto), nextCursor: page.nextCursor }, 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'post',
        path: '/organizations/{organizationId}/media',
        summary:
          'Upload an image or PDF (multipart/form-data, field "file", optional "alt", "brandId", "locationId")',
        description:
          'Without brandId/locationId the asset is organization-wide. With them it belongs to that brand or location and needs media:write there; media:read at that scope is needed to see it.',
        request: {
          params: OrganizationParams,
          body: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: z.object({
                  file: z.any().meta({ type: 'string', format: 'binary' }),
                  alt: z.string().max(300).optional(),
                  brandId: z.uuid().optional(),
                  locationId: z.uuid().optional(),
                }),
              },
            },
          },
        },
        responses: { 201: jsonResponse(Media, 'Uploaded'), ...errorResponses },
      }),
      async (c) => {
        const form = await c.req.formData();
        const file = form.get('file');
        const alt = form.get('alt');
        const formId = (name: string) => {
          const value = form.get(name);
          return typeof value === 'string' && value.length > 0 ? value : null;
        };
        if (!(file instanceof File)) {
          throw new ValidationError('A file is required', [
            { path: ['file'], message: 'Required' },
          ]);
        }
        const asset = await content.media.upload(tenantOf(c), {
          fileName: file.name,
          contentType: file.type,
          data: new Uint8Array(await file.arrayBuffer()),
          alt: typeof alt === 'string' && alt.length > 0 ? alt : null,
          brandId: formId('brandId'),
          locationId: formId('locationId'),
        });
        return c.json(toMediaDto(asset), 201);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'patch',
        path: '/organizations/{organizationId}/media/{mediaId}',
        summary: 'Update the alternative text',
        request: {
          params: MediaParams,
          body: jsonBody(z.object({ alt: z.string().max(300).nullable() }), 'Alt text'),
        },
        responses: { 200: jsonResponse(Media, 'Updated'), ...errorResponses },
      }),
      async (c) => {
        const { mediaId } = c.req.valid('param');
        const asset = await content.media.updateAlt(tenantOf(c), mediaId, c.req.valid('json').alt);
        return c.json(toMediaDto(asset), 200);
      },
    )
    .openapi(
      createRoute({
        tags,
        security,
        method: 'delete',
        path: '/organizations/{organizationId}/media/{mediaId}',
        summary: 'Delete a media asset',
        description: 'Content that still references the asset keeps the id; delivery omits it.',
        request: { params: MediaParams },
        responses: { 204: { description: 'Deleted' }, ...errorResponses },
      }),
      async (c) => {
        const { mediaId } = c.req.valid('param');
        await content.media.delete(tenantOf(c), mediaId);
        return c.body(null, 204);
      },
    );
}
