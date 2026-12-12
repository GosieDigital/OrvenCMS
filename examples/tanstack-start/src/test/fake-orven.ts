/**
 * A small in-memory stand-in for the OrvenCMS HTTP API, used as the `fetch` of a real
 * `@orven/sdk` client in tests. It implements only the routes the showcase calls, with the
 * status codes and problem+json bodies the real API uses (`packages/api`). Tests that use it
 * prove the showcase's handling of those responses; they say nothing about a live server.
 */
import type {
  AccessDto,
  ContentEntryDto,
  ContentSchemaDto,
  MediaAssetDto,
  OrganizationDto,
} from '@orven/sdk';

export const ORG_A = '01a00000-0000-7000-8000-00000000000a';
export const ORG_B = '01a00000-0000-7000-8000-00000000000b';
/** Exists on the server, but the token is not a member. */
export const ORG_FOREIGN = '01a00000-0000-7000-8000-0000000000ff';
export const TOKEN = 'test-token-0123456789abcdef';

const organization = (id: string, name: string, locale = 'de'): OrganizationDto => ({
  id,
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  defaultLocale: locale,
  defaultCurrency: 'EUR',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const SCHEMA = {
  fields: [],
  components: [],
  blocks: [],
  templates: [],
  contentTypes: [
    {
      name: 'page',
      label: 'Page',
      pluralLabel: 'Pages',
      kind: 'collection',
      fields: [{ name: 'layout', type: 'dynamicZone' }],
    },
    {
      name: 'blogPost',
      label: 'Blog post',
      pluralLabel: 'Blog posts',
      kind: 'collection',
      fields: [
        { name: 'excerpt', type: 'textarea' },
        { name: 'coverImage', type: 'media' },
        { name: 'body', type: 'richText' },
        { name: 'related', type: 'relationship' },
        { name: 'seo', type: 'component' },
      ],
    },
    {
      name: 'siteSettings',
      label: 'Site settings',
      kind: 'single',
      fields: [],
    },
  ],
} as unknown as ContentSchemaDto;

export interface FakeOrvenOptions {
  /** Permissions in ORG_A (default: everything). */
  permissions?: string[];
  /** Rejects every request with 401 (a revoked or wrong token). */
  rejectToken?: boolean;
  /** Fails like an unreachable server. */
  offline?: boolean;
}

interface Call {
  method: string;
  path: string;
  authorization: string | null;
}

const ALL_PERMISSIONS = [
  'organization:read',
  'media:read',
  'media:write',
  'content:read',
  'content:create',
  'content:update',
  'content:delete',
  'content:publish',
];

export function createFakeOrven(options: FakeOrvenOptions = {}) {
  const organizations = new Map([
    [ORG_A, organization(ORG_A, 'Alpha Group')],
    [ORG_B, organization(ORG_B, 'Beta Group', 'en')],
  ]);
  const entries = new Map<string, ContentEntryDto>();
  const media = new Map<string, MediaAssetDto>();
  const calls: Call[] = [];
  let seq = 0;
  const nextId = () => `01b00000-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  const permissions = options.permissions ?? ALL_PERMISSIONS;

  const json = (status: number, body: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const problem = (
    status: number,
    code: string,
    detail: string,
    issues?: { path: (string | number)[]; message: string }[],
  ) =>
    new Response(
      JSON.stringify({
        type: `urn:orven:problem:${code}`,
        title: code,
        status,
        detail,
        code,
        requestId: 'req-test',
        ...(issues && { issues }),
      }),
      { status, headers: { 'content-type': 'application/problem+json' } },
    );

  const can = (permission: string) => permissions.includes(permission);

  function summary(entry: ContentEntryDto) {
    const { data: _data, ...rest } = entry;
    return rest;
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    calls.push({
      method: request.method,
      path,
      authorization: request.headers.get('authorization'),
    });
    if (options.offline) throw new TypeError('fetch failed: connect ECONNREFUSED 10.0.0.7:4000');
    if (request.headers.get('authorization') !== `Bearer ${TOKEN}` || options.rejectToken) {
      return problem(401, 'unauthenticated', 'Authentication required');
    }

    if (path === '/v1/content/schema') return json(200, SCHEMA);
    if (path === '/v1/organizations' && request.method === 'GET') {
      return json(200, { data: [...organizations.values()], nextCursor: null });
    }

    const match = /^\/v1\/organizations\/([^/]+)(\/.*)?$/.exec(path);
    if (!match) return problem(404, 'not_found', 'Not found');
    const orgId = decodeURIComponent(match[1] ?? '');
    const rest = match[2] ?? '';
    // Non-members get 404, as in the real API (tenancy is not revealed).
    if (!organizations.has(orgId)) return problem(404, 'not_found', 'Organization not found');
    const inOrgA = orgId === ORG_A;
    const allowed = (permission: string) => (inOrgA ? can(permission) : true);

    if (rest === '') return json(200, organizations.get(orgId));
    if (rest === '/access') {
      const access: AccessDto = {
        organizationId: orgId,
        roles: ['editor'],
        permissions: inOrgA ? permissions : ALL_PERMISSIONS,
      } as unknown as AccessDto;
      return json(200, access);
    }

    if (rest === '/content/entries' && request.method === 'GET') {
      const contentType = url.searchParams.get('contentType');
      if (!contentType) {
        return problem(400, 'validation_failed', 'Invalid query', [
          { path: ['contentType'], message: 'Required' },
        ]);
      }
      const limit = Number(url.searchParams.get('limit') ?? '50');
      const cursor = url.searchParams.get('cursor');
      const status = url.searchParams.get('status');
      const all = [...entries.values()]
        .filter((e) => e.organizationId === orgId && e.contentType === contentType)
        .filter((e) => !status || e.status === status)
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter((e) => !cursor || e.id > cursor);
      const page = all.slice(0, limit);
      const last = page[page.length - 1];
      return json(200, {
        data: page.map(summary),
        nextCursor: all.length > limit && last ? last.id : null,
      });
    }

    if (rest === '/content/entries' && request.method === 'POST') {
      if (!allowed('content:create')) return problem(403, 'forbidden', 'Missing permission');
      const input = (await request.json()) as Partial<ContentEntryDto> & { contentType: string };
      const slugTaken = [...entries.values()].some(
        (e) => e.organizationId === orgId && e.slug === input.slug && e.locale === input.locale,
      );
      if (slugTaken) return problem(409, 'conflict', 'Slug already in use');
      const body = input.data?.body;
      if (input.contentType === 'blogPost' && !body) {
        return problem(422, 'validation_failed', 'Invalid content', [
          { path: ['data', 'body'], message: 'Body is required' },
        ]);
      }
      const now = new Date().toISOString();
      const entry: ContentEntryDto = {
        id: nextId(),
        organizationId: orgId,
        brandId: null,
        locationId: null,
        contentType: input.contentType,
        documentId: nextId(),
        locale: input.locale ?? 'de',
        template: null,
        title: input.title ?? '',
        slug: input.slug ?? null,
        data: input.data ?? {},
        schemaVersion: 1,
        revision: 1,
        status: 'draft',
        publishedRevision: null,
        publishedSlug: null,
        publishedAt: null,
        hasUnpublishedChanges: true,
        createdAt: now,
        updatedAt: now,
      };
      entries.set(entry.id, entry);
      return json(201, entry);
    }

    const entryMatch = /^\/content\/entries\/([^/]+)(\/publish|\/unpublish)?$/.exec(rest);
    if (entryMatch) {
      const entry = entries.get(entryMatch[1] ?? '');
      if (!entry || entry.organizationId !== orgId) return problem(404, 'not_found', 'Not found');
      const action = entryMatch[2];
      if (!action && request.method === 'GET') return json(200, entry);
      if (!action && request.method === 'PATCH') {
        if (!allowed('content:update')) return problem(403, 'forbidden', 'Missing permission');
        const input = (await request.json()) as Partial<ContentEntryDto> & { revision: number };
        if (input.revision !== entry.revision) {
          return problem(
            409,
            'conflict',
            'The entry was changed by someone else; reload and retry',
          );
        }
        const next = {
          ...entry,
          ...(input.title !== undefined && { title: input.title }),
          ...(input.slug !== undefined && { slug: input.slug }),
          ...(input.data !== undefined && { data: input.data }),
          revision: entry.revision + 1,
          hasUnpublishedChanges: true,
          updatedAt: new Date().toISOString(),
        };
        entries.set(entry.id, next);
        return json(200, next);
      }
      if (!action && request.method === 'DELETE') {
        if (!allowed('content:delete')) return problem(403, 'forbidden', 'Missing permission');
        entries.delete(entry.id);
        return json(204, undefined);
      }
      if (!allowed('content:publish')) return problem(403, 'forbidden', 'Missing permission');
      const next =
        action === '/publish'
          ? {
              ...entry,
              status: 'published' as const,
              publishedRevision: entry.revision,
              publishedAt: new Date().toISOString(),
              hasUnpublishedChanges: false,
            }
          : { ...entry, status: 'draft' as const, hasUnpublishedChanges: true };
      entries.set(entry.id, next);
      return json(200, next);
    }

    if (rest === '/media' && request.method === 'GET') {
      return json(200, {
        data: [...media.values()].filter((m) => m.url.includes(orgId)),
        nextCursor: null,
      });
    }
    if (rest === '/media' && request.method === 'POST') {
      if (!allowed('media:write')) return problem(403, 'forbidden', 'Missing permission');
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof Blob)) return problem(400, 'validation_failed', 'file is required');
      const id = nextId();
      const asset: MediaAssetDto = {
        id,
        brandId: null,
        locationId: null,
        url: `/media/${orgId}/${id}.png`,
        fileName: file instanceof File ? file.name : 'upload',
        contentType: file.type,
        sizeBytes: file.size,
        alt: (form.get('alt') as string | null) ?? null,
        createdAt: new Date().toISOString(),
      };
      media.set(id, asset);
      return json(201, asset);
    }
    const mediaMatch = /^\/media\/([^/]+)$/.exec(rest);
    if (mediaMatch) {
      const asset = media.get(mediaMatch[1] ?? '');
      if (!asset || !asset.url.includes(orgId)) return problem(404, 'not_found', 'Not found');
      if (request.method === 'DELETE') {
        const used = [...entries.values()].some((e) => JSON.stringify(e.data).includes(asset.id));
        if (used) {
          return problem(
            409,
            'conflict',
            'This file is used by content; remove it from the content first',
          );
        }
        media.delete(asset.id);
        return json(204, undefined);
      }
      if (request.method === 'PATCH') {
        const input = (await request.json()) as { alt: string | null };
        const next = { ...asset, alt: input.alt };
        media.set(asset.id, next);
        return json(200, next);
      }
    }
    return problem(404, 'not_found', 'Not found');
  }

  const fetchImpl: typeof globalThis.fetch = (input, init) =>
    handle(input instanceof Request ? input : new Request(input, init));

  return { fetch: fetchImpl, calls, entries, media, organizations };
}
