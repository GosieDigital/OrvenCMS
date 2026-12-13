import { z } from 'zod';
import { parseTrustedProxies, TrustedProxyConfigError } from './client-ip.server';
import type { TrustedProxies } from './client-ip.server';

/**
 * Trusted server configuration. The data source is chosen here, from the process environment,
 * and nowhere else: no request, cookie or search parameter can switch it.
 *
 * - `demo`: the local SQLite workspace. Needs no credentials and has no sign-in, so anyone who
 *   can reach the server can change its data. It is the default only outside production: a
 *   production build or `NODE_ENV=production` refuses to start without an explicit mode
 *   (fail closed), so a forgotten variable can never publish an unauthenticated admin.
 * - `connected`: a real OrvenCMS server through `@orven/sdk`. Every visitor signs in with their
 *   own OrvenCMS account (self-hosted password login); the server keeps their OrvenCMS session
 *   in an HttpOnly cookie and calls the API as them. There is no shared server credential.
 *   The API variable names follow the other OrvenCMS examples.
 */
export const SHOWCASE_MODES = ['demo', 'connected'] as const;
export type ShowcaseMode = (typeof SHOWCASE_MODES)[number];

export type ShowcaseConfig =
  | { mode: 'demo' }
  | {
      mode: 'connected';
      /** Base URL of the OrvenCMS API, without `/v1`. */
      apiUrl: string;
      /**
       * Mark the showcase's cookies `Secure` (and use the `__Host-` session cookie name).
       * Default true; browsers accept secure cookies on http://localhost. Only plain-HTTP
       * development on another host needs false, and production refuses it.
       */
      cookieSecure: boolean;
      /**
       * Reverse proxies whose `X-Forwarded-For` the showcase reads (`ORVEN_SHOWCASE_TRUSTED_PROXIES`,
       * IP addresses and CIDR ranges). Empty: the visitor is the socket peer and the header is
       * ignored. See `client-ip.server.ts`.
       */
      trustedProxies: TrustedProxies;
      /**
       * Origins the browser may load OrvenCMS images from (Content-Security-Policy `img-src`):
       * the API's own origin, plus `ORVEN_SHOWCASE_MEDIA_ORIGINS` when the API hands out media
       * URLs on another origin (its `ORVEN_PUBLIC_URL`, or a CDN).
       */
      mediaOrigins: string[];
      /** The per-visitor sign-in pre-limit (S2): failed attempts allowed per window. */
      signInLimit: { limit: number; windowMs: number };
      /** Organization to open when the visitor has not chosen one. */
      defaultOrganizationId: string | undefined;
      /** Content locale. Defaults to the organization's default locale. */
      locale: string | undefined;
    };

export class ConfigurationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid OrvenCMS showcase configuration:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigurationError';
  }
}

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const connectedSchema = z.object({
  ORVEN_API_URL: z.preprocess(
    blankToUndefined,
    z
      .url({ protocol: /^https?$/, error: 'ORVEN_API_URL must be an http(s) URL.' })
      .refine((value) => !/\/v1\/?$/.test(value), 'ORVEN_API_URL must not end with /v1.'),
  ),
  ORVEN_TOKEN: z.preprocess(
    blankToUndefined,
    z
      .undefined({
        error:
          'ORVEN_TOKEN is no longer used: connected mode signs every user in with their own ' +
          'OrvenCMS account. Remove it.',
      })
      .optional(),
  ),
  ORVEN_SHOWCASE_COOKIE_SECURE: z.preprocess(
    blankToUndefined,
    z
      .enum(['true', 'false'], { error: 'ORVEN_SHOWCASE_COOKIE_SECURE must be true or false.' })
      .default('true'),
  ),
  // Replaced by the explicit allowlist. `false` (the old default) is still accepted; `true`
  // trusted any peer's header and is refused rather than silently reinterpreted.
  ORVEN_SHOWCASE_TRUST_PROXY: z.preprocess(
    blankToUndefined,
    z
      .literal('false', {
        error:
          'ORVEN_SHOWCASE_TRUST_PROXY is no longer supported. List your reverse proxies in ' +
          'ORVEN_SHOWCASE_TRUSTED_PROXIES (IP addresses or CIDR ranges) instead.',
      })
      .optional(),
  ),
  ORVEN_SHOWCASE_TRUSTED_PROXIES: z.preprocess(blankToUndefined, z.string().max(4096).optional()),
  ORVEN_SHOWCASE_MEDIA_ORIGINS: z.preprocess(blankToUndefined, z.string().max(4096).optional()),
  ORVEN_SHOWCASE_SIGNIN_LIMIT: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'ORVEN_SHOWCASE_SIGNIN_LIMIT must be a whole number from 1 to 1000.' })
      .int({ error: 'ORVEN_SHOWCASE_SIGNIN_LIMIT must be a whole number from 1 to 1000.' })
      .min(1, { error: 'ORVEN_SHOWCASE_SIGNIN_LIMIT must be a whole number from 1 to 1000.' })
      .max(1000, { error: 'ORVEN_SHOWCASE_SIGNIN_LIMIT must be a whole number from 1 to 1000.' })
      .default(5),
  ),
  ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS must be 60 to 86400 seconds.' })
      .int({ error: 'ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS must be 60 to 86400 seconds.' })
      .min(60, { error: 'ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS must be 60 to 86400 seconds.' })
      .max(86_400, { error: 'ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS must be 60 to 86400 seconds.' })
      .default(900),
  ),
  ORVEN_ORGANIZATION_ID: z.preprocess(
    blankToUndefined,
    z.uuid({ error: 'ORVEN_ORGANIZATION_ID must be a UUID.' }).optional(),
  ),
  ORVEN_LOCALE: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'ORVEN_LOCALE must look like "de" or "en-GB".')
      .optional(),
  ),
});

export interface LoadOptions {
  /**
   * Whether this is a production runtime. Defaults to {@link isProductionRuntime}. Production
   * requires an explicit `ORVEN_SHOWCASE_MODE`.
   */
  production?: boolean;
}

/**
 * Any built bundle (`vite build`, also served by `vite preview`) or `NODE_ENV=production`.
 * Either one is enough. The build flag is fixed at build time and does not depend on
 * `NODE_ENV`: Vite turns `import.meta.env.PROD` off for a build made with
 * `NODE_ENV=development`, which must still not fall back to the demo. Only the Vite dev server
 * and Vitest count as development.
 */
export function isProductionRuntime(env: Record<string, string | undefined>): boolean {
  return (
    import.meta.env.ORVEN_PRODUCTION_BUILD === true ||
    import.meta.env.PROD ||
    env.NODE_ENV === 'production'
  );
}

/** Parses the environment. Messages name the variable but never echo its value. */
export function loadShowcaseConfig(
  env: Record<string, string | undefined>,
  options: LoadOptions = {},
): ShowcaseConfig {
  const production = options.production ?? isProductionRuntime(env);
  const explicitMode = blankToUndefined(env.ORVEN_SHOWCASE_MODE);
  if (explicitMode === undefined && production) {
    // Fail closed: never fall back to the unauthenticated demo in production.
    throw new ConfigurationError([
      `ORVEN_SHOWCASE_MODE must be set in production (one of ${SHOWCASE_MODES.join(', ')}).`,
    ]);
  }
  const mode = explicitMode ?? 'demo';
  if (mode === 'demo') return { mode: 'demo' };
  if (mode !== 'connected') {
    throw new ConfigurationError([
      `ORVEN_SHOWCASE_MODE must be one of ${SHOWCASE_MODES.join(', ')}.`,
    ]);
  }
  const parsed = connectedSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigurationError(parsed.error.issues.map((issue) => issue.message));
  }
  const cookieSecure = parsed.data.ORVEN_SHOWCASE_COOKIE_SECURE === 'true';
  if (!cookieSecure && production) {
    throw new ConfigurationError([
      'ORVEN_SHOWCASE_COOKIE_SECURE must not be false in production (HTTPS is required).',
    ]);
  }
  let trustedProxies: TrustedProxies;
  try {
    trustedProxies = parseTrustedProxies(
      (parsed.data.ORVEN_SHOWCASE_TRUSTED_PROXIES ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== ''),
    );
  } catch (error) {
    if (!(error instanceof TrustedProxyConfigError)) throw error;
    throw new ConfigurationError([`ORVEN_SHOWCASE_TRUSTED_PROXIES: ${error.message}`]);
  }
  const mediaOrigins = parseMediaOrigins(
    parsed.data.ORVEN_API_URL,
    parsed.data.ORVEN_SHOWCASE_MEDIA_ORIGINS,
    production,
  );
  return {
    mode: 'connected',
    apiUrl: parsed.data.ORVEN_API_URL.replace(/\/+$/, ''),
    cookieSecure,
    trustedProxies,
    mediaOrigins,
    signInLimit: {
      limit: parsed.data.ORVEN_SHOWCASE_SIGNIN_LIMIT,
      windowMs: parsed.data.ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS * 1000,
    },
    defaultOrganizationId: parsed.data.ORVEN_ORGANIZATION_ID,
    locale: parsed.data.ORVEN_LOCALE,
  };
}

const MEDIA_ORIGINS_ERROR =
  'ORVEN_SHOWCASE_MEDIA_ORIGINS must list origins such as https://media.example.com, ' +
  'separated by commas: no paths, wildcards or other schemes.';

/**
 * The image origins of the Content-Security-Policy: the API's origin first, then the listed
 * extra origins. Each entry must be exactly an origin (`scheme://host[:port]`), so no value can
 * add a path, a wildcard or another directive. Production accepts only `https:` extra origins.
 */
function parseMediaOrigins(apiUrl: string, extra: string | undefined, production: boolean) {
  const origins = [new URL(apiUrl).origin];
  const entries = (extra ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/$/, ''))
    .filter((entry) => entry !== '');
  if (entries.length > 10) throw new ConfigurationError([MEDIA_ORIGINS_ERROR]);
  for (const entry of entries) {
    let origin: string;
    try {
      origin = new URL(entry).origin;
    } catch {
      throw new ConfigurationError([MEDIA_ORIGINS_ERROR]);
    }
    const allowedScheme = production ? origin.startsWith('https://') : /^https?:\/\//.test(origin);
    const plainHost = /^https?:\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d+)?$/.test(origin);
    if (origin !== entry.toLowerCase() || !plainHost || !allowedScheme) {
      throw new ConfigurationError([
        production && entry.startsWith('http://')
          ? 'ORVEN_SHOWCASE_MEDIA_ORIGINS must use https:// in production.'
          : MEDIA_ORIGINS_ERROR,
      ]);
    }
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

export class WrongModeError extends Error {
  constructor(expected: 'demo' | 'connected') {
    super(
      expected === 'connected'
        ? 'This operation needs connected mode (ORVEN_SHOWCASE_MODE=connected).'
        : 'This operation belongs to the local demo and is disabled in connected mode.',
    );
    this.name = 'WrongModeError';
  }
}

let cached: ShowcaseConfig | undefined;

/** The process-wide configuration, parsed once. Throws `ConfigurationError` when invalid. */
export function getShowcaseConfig(): ShowcaseConfig {
  if (cached) return cached;
  cached = loadShowcaseConfig(process.env);
  if (cached.mode === 'demo' && isProductionRuntime(process.env)) {
    console.warn(
      '[showcase] ORVEN_SHOWCASE_MODE=demo in production: the demo has no sign-in, so anyone ' +
        'who can reach this server can change its data. Expose it only on a trusted network.',
    );
  }
  return cached;
}

export function getShowcaseMode(): ShowcaseMode {
  return getShowcaseConfig().mode;
}

/** Guards the demo services: they read the local SQLite file and must not run when connected. */
export function assertDemoMode(): void {
  if (getShowcaseMode() !== 'demo') throw new WrongModeError('demo');
}
