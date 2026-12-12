import type {
  BrandDto,
  CreateBrandInput,
  CreateDishInput,
  CreateLocationInput,
  CreateOrganizationInput,
  DishDto,
  LocationDto,
  OrganizationDto,
  UpdateDishInput,
} from '@orven/gastronomy';
import type {
  AccessDto,
  ActiveScope,
  AddMemberInput,
  ChangePasswordInput,
  ContentEntryDto,
  ContentEntryFilter,
  ContentEntrySummaryDto,
  ContentSchemaDto,
  ContentVersionDto,
  CreateContentEntryInput,
  DeliveryListItem,
  DeliveryQuery,
  LoginInput,
  MediaAssetDto,
  MediaUploadInput,
  MemberDto,
  PreviewTokenDto,
  ResolvedContentDto,
  SessionDto,
  SetupInput,
  SetupStatus,
  UpdateContentEntryInput,
} from './types.js';

export interface ProblemDocument {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  requestId?: string;
  issues?: { path: (string | number)[]; message: string }[];
  /**
   * Stable refinement of `code`. For `conflict` (409): `slug_taken`,
   * `published_slug_taken`, `stale_revision`, `locale_exists`, `single_entry_exists`,
   * `media_in_use`, `already_exists`, `reference_conflict`. Absent for other
   * conflicts. Branch on `code`/`reason`, never on `detail` text.
   */
  reason?: ConflictReason | (string & {});
  /** Public details: the input `field` concerned, or the server's `currentRevision`. */
  details?: { field?: string; currentRevision?: number };
}

/** Documented `reason` values of 409 `conflict` problems. */
export type ConflictReason =
  | 'slug_taken'
  | 'published_slug_taken'
  | 'stale_revision'
  | 'locale_exists'
  | 'single_entry_exists'
  | 'media_in_use'
  | 'already_exists'
  | 'reference_conflict';

/** Thrown for every non-2xx response. Carries the server's problem document. */
export class OrvenApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** The problem's stable `reason` (e.g. `slug_taken`), if the server sent one. */
  readonly reason: string | undefined;
  readonly problem: ProblemDocument | undefined;

  constructor(status: number, problem: ProblemDocument | undefined, fallbackMessage: string) {
    super(problem?.detail ?? fallbackMessage);
    this.name = 'OrvenApiError';
    this.status = status;
    this.code = problem?.code ?? 'http_error';
    this.reason = typeof problem?.reason === 'string' ? problem.reason : undefined;
    this.problem = problem;
  }
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export interface PageOptions {
  limit?: number;
  cursor?: string;
}

export type TokenProvider = string | (() => string | undefined | Promise<string | undefined>);

/** Describes the request that failed, for `onError`. */
export interface FailedRequest {
  method: string;
  /** Path without the base URL and query, e.g. `/v1/auth/session`. */
  path: string;
}

export interface OrvenClientOptions {
  /**
   * Base URL of the API, e.g. https://cms.example.com (without /v1). Relative
   * values such as "/api" or "" (same origin) resolve against the page in browsers.
   */
  baseUrl: string;
  /** Bearer token or a function returning one (called per request). */
  token?: TokenProvider;
  /**
   * Fetch credentials mode. Use `'include'` (or the default `'same-origin'`)
   * for cookie sessions; the SDK then sends the CSRF token on unsafe requests.
   */
  credentials?: RequestInit['credentials'];
  /**
   * CSRF token for cookie sessions. The SDK also picks it up automatically from
   * `setup.complete`, `auth.login` and `auth.session` responses.
   */
  csrfToken?: string;
  fetch?: typeof globalThis.fetch;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Active brand/location sent with every request of this client (see `withScope`). */
  scope?: ActiveScope;
  /** Called for every failed request before the error is thrown (e.g. to detect expired sessions). */
  onError?: (error: OrvenApiError, request: FailedRequest) => void;
}

type Query = Record<string, string | number | undefined>;

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_HEADER = 'x-orven-csrf';
export const BRAND_HEADER = 'x-orven-brand';
export const LOCATION_HEADER = 'x-orven-location';

/** The current page URL in browsers; `undefined` in Node.js and edge runtimes. */
function pageLocation(): string | undefined {
  return (globalThis as { location?: { href: string } }).location?.href;
}

interface SharedState {
  csrfToken: string | undefined;
}

type ClientSurface = ReturnType<typeof buildSurface>;

export interface OrvenClient extends ClientSurface {
  /** A client that sends the given active brand/location with every request (shares the session). */
  withScope(scope: ActiveScope): OrvenClient;
}

/** Framework-agnostic client for the OrvenCMS REST API (browser, Node.js, edge). */
export function createOrvenClient(options: OrvenClientOptions): OrvenClient {
  return makeClient(options, { csrfToken: options.csrfToken });
}

function makeClient(options: OrvenClientOptions, state: SharedState): OrvenClient {
  return {
    ...buildSurface(options, state),
    withScope: (scope) => makeClient({ ...options, scope }, state),
  };
}

function buildSurface(options: OrvenClientOptions, state: SharedState) {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const baseUrl = options.baseUrl.replace(/\/+$/, '');

  const resolveToken = async (): Promise<string | undefined> =>
    typeof options.token === 'function' ? options.token() : options.token;

  /** Absolute URL for a server path (handles relative base URLs in browsers). */
  const url = (path: string): URL => new URL(`${baseUrl}${path}`, pageLocation());

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
  ): Promise<T> {
    const target = url(path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) target.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    const token = await resolveToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (UNSAFE_METHODS.has(method) && state.csrfToken) headers[CSRF_HEADER] = state.csrfToken;
    if (options.scope?.brandId) headers[BRAND_HEADER] = options.scope.brandId;
    if (options.scope?.locationId) headers[LOCATION_HEADER] = options.scope.locationId;
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) headers['content-type'] = 'application/json';

    const response = await fetchImpl(target, {
      method,
      headers,
      ...(options.credentials && { credentials: options.credentials }),
      ...(body !== undefined && { body: isForm ? body : JSON.stringify(body) }),
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const problem =
        parsed !== null && typeof parsed === 'object' && 'status' in parsed
          ? (parsed as ProblemDocument)
          : undefined;
      const error = new OrvenApiError(
        response.status,
        problem,
        `Request failed with status ${String(response.status)}`,
      );
      options.onError?.(error, { method, path });
      throw error;
    }
    return parsed as T;
  }

  /** Remembers the CSRF token of a cookie session. */
  const rememberSession = (session: SessionDto): SessionDto => {
    state.csrfToken = session.csrfToken ?? undefined;
    return session;
  };

  const enc = encodeURIComponent;
  const org = (organizationId: string) => `/v1/organizations/${enc(organizationId)}`;
  const entry = (organizationId: string, entryId: string) =>
    `${org(organizationId)}/content/entries/${enc(entryId)}`;

  return {
    /** The CSRF token currently sent on unsafe requests (cookie sessions). */
    getCsrfToken: (): string | undefined => state.csrfToken,
    setCsrfToken: (token: string | undefined): void => {
      state.csrfToken = token;
    },
    /** Resolves a server-relative URL (preview links, media) against the API base URL. */
    resolveUrl: (path: string): string =>
      path.startsWith('/') && !path.startsWith('//') ? `${baseUrl}${path}` : path,

    setup: {
      status: () => request<SetupStatus>('GET', '/v1/setup/status'),
      /** Creates the first administrator and organization; signs the administrator in. */
      complete: async (input: SetupInput) =>
        rememberSession(await request<SessionDto>('POST', '/v1/setup', input)),
    },
    auth: {
      login: async (input: LoginInput) =>
        rememberSession(await request<SessionDto>('POST', '/v1/auth/login', input)),
      logout: async () => {
        try {
          await request<undefined>('POST', '/v1/auth/logout');
        } finally {
          state.csrfToken = undefined;
        }
      },
      session: async () => rememberSession(await request<SessionDto>('GET', '/v1/auth/session')),
      changePassword: (input: ChangePasswordInput) =>
        request<undefined>('POST', '/v1/auth/password', input),
    },
    /** The caller's roles and effective permissions in an organization (server-computed). */
    access: (organizationId: string) => request<AccessDto>('GET', `${org(organizationId)}/access`),
    members: {
      list: (organizationId: string) =>
        request<{ data: MemberDto[] }>('GET', `${org(organizationId)}/members`),
      add: (organizationId: string, input: AddMemberInput) =>
        request<MemberDto>('POST', `${org(organizationId)}/members`, input),
      revoke: (organizationId: string, memberId: string) =>
        request<undefined>('DELETE', `${org(organizationId)}/members/${enc(memberId)}`),
    },
    organizations: {
      list: () => request<Page<OrganizationDto>>('GET', '/v1/organizations'),
      get: (organizationId: string) => request<OrganizationDto>('GET', org(organizationId)),
      create: (input: CreateOrganizationInput) =>
        request<OrganizationDto>('POST', '/v1/organizations', input),
    },
    brands: {
      list: (organizationId: string, page: PageOptions = {}) =>
        request<Page<BrandDto>>('GET', `${org(organizationId)}/brands`, undefined, { ...page }),
      get: (organizationId: string, brandId: string) =>
        request<BrandDto>('GET', `${org(organizationId)}/brands/${enc(brandId)}`),
      create: (organizationId: string, input: CreateBrandInput) =>
        request<BrandDto>('POST', `${org(organizationId)}/brands`, input),
    },
    locations: {
      list: (organizationId: string, filter: PageOptions & { brandId?: string } = {}) =>
        request<Page<LocationDto>>('GET', `${org(organizationId)}/locations`, undefined, {
          ...filter,
        }),
      get: (organizationId: string, locationId: string) =>
        request<LocationDto>('GET', `${org(organizationId)}/locations/${enc(locationId)}`),
      create: (organizationId: string, brandId: string, input: CreateLocationInput) =>
        request<LocationDto>(
          'POST',
          `${org(organizationId)}/brands/${enc(brandId)}/locations`,
          input,
        ),
    },
    dishes: {
      list: (
        organizationId: string,
        filter: PageOptions & { brandId?: string; status?: DishDto['status'] } = {},
      ) => request<Page<DishDto>>('GET', `${org(organizationId)}/dishes`, undefined, { ...filter }),
      get: (organizationId: string, dishId: string) =>
        request<DishDto>('GET', `${org(organizationId)}/dishes/${enc(dishId)}`),
      create: (organizationId: string, input: CreateDishInput) =>
        request<DishDto>('POST', `${org(organizationId)}/dishes`, input),
      update: (organizationId: string, dishId: string, input: UpdateDishInput) =>
        request<DishDto>('PATCH', `${org(organizationId)}/dishes/${enc(dishId)}`, input),
      delete: (organizationId: string, dishId: string) =>
        request<undefined>('DELETE', `${org(organizationId)}/dishes/${enc(dishId)}`),
    },
    content: {
      /** Content types, blocks, components, templates and field types. */
      schema: () => request<ContentSchemaDto>('GET', '/v1/content/schema'),
      entries: {
        list: (organizationId: string, filter: ContentEntryFilter) =>
          request<Page<ContentEntrySummaryDto>>(
            'GET',
            `${org(organizationId)}/content/entries`,
            undefined,
            { ...filter },
          ),
        get: (organizationId: string, entryId: string) =>
          request<ContentEntryDto>('GET', entry(organizationId, entryId)),
        create: (organizationId: string, input: CreateContentEntryInput) =>
          request<ContentEntryDto>('POST', `${org(organizationId)}/content/entries`, input),
        /** Saves the draft. Throws `OrvenApiError` 409 when `revision` is stale. */
        update: (organizationId: string, entryId: string, input: UpdateContentEntryInput) =>
          request<ContentEntryDto>('PATCH', entry(organizationId, entryId), input),
        publish: (organizationId: string, entryId: string, options: { revision?: number } = {}) =>
          request<ContentEntryDto>('POST', `${entry(organizationId, entryId)}/publish`, options),
        unpublish: (organizationId: string, entryId: string) =>
          request<ContentEntryDto>('POST', `${entry(organizationId, entryId)}/unpublish`),
        delete: (organizationId: string, entryId: string) =>
          request<undefined>('DELETE', entry(organizationId, entryId)),
        versions: (organizationId: string, entryId: string) =>
          request<{ data: ContentVersionDto[] }>(
            'GET',
            `${entry(organizationId, entryId)}/versions`,
          ),
        restore: (organizationId: string, entryId: string, revision: number) =>
          request<ContentEntryDto>(
            'POST',
            `${entry(organizationId, entryId)}/versions/${String(revision)}/restore`,
          ),
        /** Draft with resolved references (authenticated). */
        preview: (organizationId: string, entryId: string) =>
          request<ResolvedContentDto>('GET', `${entry(organizationId, entryId)}/preview`),
        /** Short-lived signed preview link for a frontend. */
        previewToken: (organizationId: string, entryId: string) =>
          request<PreviewTokenDto>('POST', `${entry(organizationId, entryId)}/preview-token`),
      },
    },
    media: {
      list: (organizationId: string, page: PageOptions = {}) =>
        request<Page<MediaAssetDto>>('GET', `${org(organizationId)}/media`, undefined, {
          ...page,
        }),
      upload: (organizationId: string, input: MediaUploadInput) => {
        const form = new FormData();
        const name =
          input.fileName ??
          (typeof File !== 'undefined' && input.file instanceof File ? input.file.name : 'upload');
        form.set('file', input.file, name);
        if (input.alt !== undefined && input.alt !== '') form.set('alt', input.alt);
        if (input.brandId) form.set('brandId', input.brandId);
        if (input.locationId) form.set('locationId', input.locationId);
        return request<MediaAssetDto>('POST', `${org(organizationId)}/media`, form);
      },
      update: (organizationId: string, mediaId: string, input: { alt: string | null }) =>
        request<MediaAssetDto>('PATCH', `${org(organizationId)}/media/${enc(mediaId)}`, input),
      delete: (organizationId: string, mediaId: string) =>
        request<undefined>('DELETE', `${org(organizationId)}/media/${enc(mediaId)}`),
    },
    /** Public delivery API (published content only; no credentials needed). */
    delivery: {
      /** One published entry by slug, or the single-type entry when `slug` is omitted. */
      get: (
        organizationId: string,
        contentType: string,
        slug: string | null,
        query: DeliveryQuery,
      ) =>
        request<ResolvedContentDto>(
          'GET',
          `/delivery/v1/${enc(organizationId)}/${enc(contentType)}${slug === null ? '' : `/${enc(slug)}`}`,
          undefined,
          { ...query },
        ),
      list: (organizationId: string, contentType: string, query: DeliveryQuery & PageOptions) =>
        request<Page<DeliveryListItem>>(
          'GET',
          `/delivery/v1/${enc(organizationId)}/${enc(contentType)}`,
          undefined,
          { ...query },
        ),
      /** Draft content for a preview token (as created by `content.entries.previewToken`). */
      preview: (token: string) =>
        request<ResolvedContentDto>('GET', '/preview', undefined, { token }),
    },
    system: {
      health: () => request<{ status: 'ok' }>('GET', '/health'),
    },
  };
}
