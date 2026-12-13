/**
 * A small in-memory stand-in for the OrvenCMS HTTP API, used as the `fetch` of a real
 * `@orven/sdk` client in tests. It implements only the routes the showcase calls, with the
 * status codes, problem+json bodies and cookie-session rules the real API uses
 * (`packages/api`): password login that sets the session only in `Set-Cookie`, per-session
 * CSRF tokens on unsafe requests, 401 for missing or ended sessions, 404 for organizations the
 * user is not a member of, 403 without the permission. Tests that use it prove the showcase's
 * handling of those responses; they say nothing about a live server.
 */
import { randomBytes } from 'node:crypto';
import type {
  AccessDto,
  ContentEntryDto,
  ContentSchemaDto,
  MediaAssetDto,
  OrganizationDto,
  SessionDto,
  SetupStatus,
} from '@orven/sdk';

export const ORG_A = '01a00000-0000-7000-8000-00000000000a';
export const ORG_B = '01a00000-0000-7000-8000-00000000000b';
/** Exists on the server, but no test user is a member. */
export const ORG_FOREIGN = '01a00000-0000-7000-8000-0000000000ff';

/** Alice: editor in ORG_A (permissions configurable) and ORG_B. */
export const ALICE = {
  id: '01b00000-0000-7000-8000-0000000000a1',
  email: 'alice@example.com',
  password: 'alice-password-1',
};
/** Victor: viewer in ORG_B only. */
export const VICTOR = {
  id: '01b00000-0000-7000-8000-0000000000b1',
  email: 'victor@example.com',
  password: 'victor-pass-123',
};

const organization = (id: string, name: string, locale = 'de'): OrganizationDto => ({
  id,
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  defaultLocale: locale,
  defaultCurrency: 'EUR',
  revision: 1,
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
  /** Alice's permissions in ORG_A (default: everything). */
  permissions?: string[];
  /** Fails like an unreachable server. */
  offline?: boolean;
  /** The API's `ORVEN_COOKIE_SECURE` (default false: the `orven_session` cookie). */
  secureCookies?: boolean;
  /** `GET /v1/setup/status` (default: an installed self-hosted server). */
  setup?: Partial<SetupStatus>;
  /** Issue known-device cookies on sign-in, as OrvenCMS since #26 (default true). */
  deviceCookies?: boolean;
}

/** OrvenCMS lockout and device rules (P3-09): `LOCKOUT_POLICY`, `DEVICE_POLICY`. */
export const FAKE_LOCKOUT = { maxFailures: 10, deviceMaxFailures: 5, deviceTtlMs: 30 * 86_400_000 };

interface FakeDevice {
  userId: string;
  expiresAt: Date;
  failures: number;
}

interface Call {
  method: string;
  path: string;
  authorization: string | null;
  cookie: string | null;
  csrf: string | null;
  forwardedFor: string | null;
}

interface FakeSession {
  userId: string;
  csrfToken: string;
}

const READ_PERMISSIONS = ['organization:read', 'media:read', 'content:read'];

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
  const cookieName = options.secureCookies ? '__Host-orven_session' : 'orven_session';
  const deviceCookieName = options.secureCookies ? '__Host-orven_device' : 'orven_device';
  const devices = new Map<string, FakeDevice>();
  const accountFailures = new Map<string, number>();
  const setup: SetupStatus = {
    deploymentMode: 'self-hosted',
    installed: true,
    setupAvailable: false,
    requiresSetupToken: false,
    passwordLogin: true,
    ...options.setup,
  };
  const users = [ALICE, VICTOR];
  /** userId → organizationId → { roles, permissions } */
  const memberships = new Map<string, Map<string, { roles: string[]; permissions: string[] }>>([
    [
      ALICE.id,
      new Map([
        [ORG_A, { roles: ['editor'], permissions }],
        [ORG_B, { roles: ['editor'], permissions: ALL_PERMISSIONS }],
      ]),
    ],
    [VICTOR.id, new Map([[ORG_B, { roles: ['viewer'], permissions: READ_PERMISSIONS }]])],
  ]);
  /** OrvenCMS stores only a hash; the fake keys by token, which is enough for tests. */
  const sessions = new Map<string, FakeSession>();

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
    extra?: { reason: string; details?: Record<string, unknown> },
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
        ...extra,
      }),
      { status, headers: { 'content-type': 'application/problem+json' } },
    );

  const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  const token = () => randomBytes(32).toString('base64url');

  function sessionView(userId: string, session: FakeSession): SessionDto {
    const user = users.find((candidate) => candidate.id === userId);
    return {
      user: {
        id: userId,
        email: user?.email ?? null,
        displayName: user ? `${user.email.split('@')[0]}` : null,
      },
      authMethod: 'session',
      csrfToken: session.csrfToken,
      expiresAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      memberships: [],
      permissions: ALL_PERMISSIONS,
    } as unknown as SessionDto;
  }

  /** A cookie of the request, the way the API reads it (`getCookie`). */
  function cookieOf(request: Request, wanted: string): string | undefined {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const [name, ...value] = part.trim().split('=');
      if (name === wanted) return value.join('=');
    }
    return undefined;
  }
  const sessionTokenOf = (request: Request) => cookieOf(request, cookieName);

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
      cookie: request.headers.get('cookie'),
      csrf: request.headers.get('x-orven-csrf'),
      forwardedFor: request.headers.get('x-forwarded-for'),
    });
    if (options.offline) throw new TypeError('fetch failed: connect ECONNREFUSED 10.0.0.7:4000');

    // Public routes.
    if (path === '/v1/setup/status') return json(200, setup);
    if (path === '/v1/auth/login' && request.method === 'POST') {
      if (setup.deploymentMode === 'cloud') {
        return problem(409, 'invalid_state', 'Password login is not available in cloud mode');
      }
      const input = (await request.json()) as { email?: string; password?: string };
      const user = users.find((u) => u.email === input.email?.toLowerCase());
      // Mirrors `accounts.sessions.login`: a valid, unexpired device of THIS account skips the
      // account lock; the password is always checked; device failures revoke it after 5.
      const presented = cookieOf(request, deviceCookieName);
      const known = presented === undefined ? undefined : devices.get(presented);
      const trusted =
        user && known && known.userId === user.id && known.expiresAt > new Date()
          ? known
          : undefined;
      if (!user) return problem(401, 'unauthenticated', 'Invalid email or password');
      const locked = (accountFailures.get(user.id) ?? 0) >= FAKE_LOCKOUT.maxFailures;
      if ((locked && !trusted) || user.password !== input.password) {
        accountFailures.set(user.id, (accountFailures.get(user.id) ?? 0) + 1);
        if (trusted && presented !== undefined) {
          trusted.failures += 1;
          if (trusted.failures >= FAKE_LOCKOUT.deviceMaxFailures) devices.delete(presented);
        }
        return problem(401, 'unauthenticated', 'Invalid email or password');
      }
      // A known-device success never clears an active lock (review M1 upstream).
      if (!locked) accountFailures.delete(user.id);
      const sessionToken = token();
      const session = { userId: user.id, csrfToken: token() };
      sessions.set(sessionToken, session);
      const response = json(200, sessionView(user.id, session));
      const secure = options.secureCookies ? '; Secure' : '';
      response.headers.append(
        'set-cookie',
        `${cookieName}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict${secure}`,
      );
      if (options.deviceCookies !== false) {
        let deviceToken = trusted && presented !== undefined ? presented : undefined;
        if (deviceToken && trusted) {
          trusted.failures = 0;
        } else {
          deviceToken = token();
          devices.set(deviceToken, {
            userId: user.id,
            expiresAt: new Date(Date.now() + FAKE_LOCKOUT.deviceTtlMs),
            failures: 0,
          });
        }
        const expiresAt = devices.get(deviceToken)?.expiresAt ?? new Date();
        response.headers.append(
          'set-cookie',
          `${deviceCookieName}=${deviceToken}; Path=/; Expires=${expiresAt.toUTCString()}; ` +
            `HttpOnly; SameSite=Strict${secure}`,
        );
      }
      return response;
    }

    // Everything else needs a session (the showcase never sends bearer tokens).
    const sessionToken = sessionTokenOf(request);
    const session = sessionToken === undefined ? undefined : sessions.get(sessionToken);
    if (request.headers.get('authorization') !== null || !session || sessionToken === undefined) {
      return problem(401, 'unauthenticated', 'Session expired or invalid');
    }
    if (UNSAFE.has(request.method) && request.headers.get('x-orven-csrf') !== session.csrfToken) {
      return problem(403, 'forbidden', 'Missing or invalid CSRF token');
    }
    const userOrgs = memberships.get(session.userId) ?? new Map();

    if (path === '/v1/auth/session') return json(200, sessionView(session.userId, session));
    if (path === '/v1/auth/logout' && request.method === 'POST') {
      sessions.delete(sessionToken);
      return new Response(null, {
        status: 204,
        headers: { 'set-cookie': `${cookieName}=; Path=/; Max-Age=0` },
      });
    }
    if (path === '/v1/content/schema') return json(200, SCHEMA);
    if (path === '/v1/organizations' && request.method === 'GET') {
      const data = [...organizations.values()].filter((o) => userOrgs.has(o.id));
      return json(200, { data, nextCursor: null });
    }

    const match = /^\/v1\/organizations\/([^/]+)(\/.*)?$/.exec(path);
    if (!match) return problem(404, 'not_found', 'Not found');
    const orgId = decodeURIComponent(match[1] ?? '');
    const rest = match[2] ?? '';
    // Non-members get 404, as in the real API (tenancy is not revealed).
    const membership = userOrgs.get(orgId);
    if (!organizations.has(orgId) || !membership) {
      return problem(404, 'not_found', 'Organization not found');
    }
    const allowed = (permission: string) => membership.permissions.includes(permission);

    if (rest === '') return json(200, organizations.get(orgId));
    if (rest === '/access') {
      const access: AccessDto = {
        organizationId: orgId,
        roles: membership.roles,
        permissions: membership.permissions,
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
      if (slugTaken) {
        return problem(409, 'conflict', 'Slug already in use', undefined, {
          reason: 'slug_taken',
          details: { field: 'slug' },
        });
      }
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
            undefined,
            { reason: 'stale_revision', details: { currentRevision: entry.revision } },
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
      if (action === '/publish') {
        const body = (await request.json()) as { revision?: number };
        if (body.revision !== entry.revision) {
          return problem(
            409,
            'conflict',
            'The entry was changed by someone else; reload and retry',
            undefined,
            { reason: 'stale_revision', details: { currentRevision: entry.revision } },
          );
        }
      }
      const next =
        action === '/publish'
          ? {
              ...entry,
              // Publishing is a write: it advances the revision, like the real API (DB-01).
              revision: entry.revision + 1,
              status: 'published' as const,
              publishedRevision: entry.revision + 1,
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
            undefined,
            { reason: 'media_in_use' },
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

  return {
    fetch: fetchImpl,
    calls,
    entries,
    media,
    organizations,
    /** Live OrvenCMS sessions by token (only the test sees tokens). */
    sessions,
    cookieName,
    deviceCookieName,
    /** Known devices by token (only the test sees tokens). */
    devices,
    /** Wrong passwords per user id since the last success (the account lock). */
    accountFailures,
    /** Ends every session of a user on the "server" (logout elsewhere, password change). */
    revokeSessionsOf(userId: string) {
      for (const [key, value] of sessions) if (value.userId === userId) sessions.delete(key);
    },
  };
}
