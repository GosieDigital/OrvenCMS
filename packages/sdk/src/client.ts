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

export interface ProblemDocument {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  requestId?: string;
  issues?: { path: (string | number)[]; message: string }[];
}

/** Thrown for every non-2xx response. Carries the server's problem document. */
export class OrvenApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: ProblemDocument | undefined;

  constructor(status: number, problem: ProblemDocument | undefined, fallbackMessage: string) {
    super(problem?.detail ?? fallbackMessage);
    this.name = 'OrvenApiError';
    this.status = status;
    this.code = problem?.code ?? 'http_error';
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

export interface OrvenClientOptions {
  /** Base URL of the API, e.g. https://cms.example.com (without /v1). */
  baseUrl: string;
  /** Bearer token or a function returning one (called per request). */
  token?: TokenProvider;
  fetch?: typeof globalThis.fetch;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
}

type Query = Record<string, string | number | undefined>;

/** The current page URL in browsers; `undefined` in Node.js and edge runtimes. */
function pageLocation(): string | undefined {
  return (globalThis as { location?: { href: string } }).location?.href;
}

export type OrvenClient = ReturnType<typeof createOrvenClient>;

/** Framework-agnostic client for the OrvenCMS REST API (browser, Node.js, edge). */
export function createOrvenClient(options: OrvenClientOptions) {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const baseUrl = options.baseUrl.replace(/\/+$/, '');

  const resolveToken = async (): Promise<string | undefined> =>
    typeof options.token === 'function' ? options.token() : options.token;

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
  ): Promise<T> {
    // Relative base URLs (e.g. "/api") resolve against the page in browsers.
    const url = new URL(`${baseUrl}${path}`, pageLocation());
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    const token = await resolveToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';

    const response = await fetchImpl(url, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const parsed: unknown = text.length > 0 ? JSON.parse(text) : undefined;
    if (!response.ok) {
      throw new OrvenApiError(
        response.status,
        parsed as ProblemDocument | undefined,
        `Request failed with status ${response.status}`,
      );
    }
    return parsed as T;
  }

  const org = (organizationId: string) => `/v1/organizations/${encodeURIComponent(organizationId)}`;

  return {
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
        request<BrandDto>('GET', `${org(organizationId)}/brands/${encodeURIComponent(brandId)}`),
      create: (organizationId: string, input: CreateBrandInput) =>
        request<BrandDto>('POST', `${org(organizationId)}/brands`, input),
    },
    locations: {
      list: (organizationId: string, filter: PageOptions & { brandId?: string } = {}) =>
        request<Page<LocationDto>>('GET', `${org(organizationId)}/locations`, undefined, {
          ...filter,
        }),
      get: (organizationId: string, locationId: string) =>
        request<LocationDto>(
          'GET',
          `${org(organizationId)}/locations/${encodeURIComponent(locationId)}`,
        ),
      create: (organizationId: string, brandId: string, input: CreateLocationInput) =>
        request<LocationDto>(
          'POST',
          `${org(organizationId)}/brands/${encodeURIComponent(brandId)}/locations`,
          input,
        ),
    },
    dishes: {
      list: (
        organizationId: string,
        filter: PageOptions & { brandId?: string; status?: DishDto['status'] } = {},
      ) => request<Page<DishDto>>('GET', `${org(organizationId)}/dishes`, undefined, { ...filter }),
      get: (organizationId: string, dishId: string) =>
        request<DishDto>('GET', `${org(organizationId)}/dishes/${encodeURIComponent(dishId)}`),
      create: (organizationId: string, input: CreateDishInput) =>
        request<DishDto>('POST', `${org(organizationId)}/dishes`, input),
      update: (organizationId: string, dishId: string, input: UpdateDishInput) =>
        request<DishDto>(
          'PATCH',
          `${org(organizationId)}/dishes/${encodeURIComponent(dishId)}`,
          input,
        ),
      delete: (organizationId: string, dishId: string) =>
        request<undefined>('DELETE', `${org(organizationId)}/dishes/${encodeURIComponent(dishId)}`),
    },
    system: {
      health: () => request<{ status: 'ok' }>('GET', '/health'),
    },
  };
}
