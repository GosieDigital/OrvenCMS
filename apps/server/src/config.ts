import { DEPLOYMENT_MODES, type DeploymentMode } from '@orven/accounts';
import { PASSWORD_ACCOUNT_ISSUER } from '@orven/auth';
import { ConfigurationError, toValidationIssues } from '@orven/core';
import { LOG_LEVELS } from '@orven/logger';
import { z } from 'zod';
import { parseTrustedProxies, TrustedProxyConfigError, type TrustedProxies } from './client-ip.js';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0),
);

const secret = z.string().min(32, 'Must be at least 32 characters');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Required and never guessed: decides between the setup wizard and cloud identity. */
  ORVEN_DEPLOYMENT_MODE: z.enum(DEPLOYMENT_MODES, {
    error: 'must be set explicitly to "self-hosted" or "cloud"',
  }),
  ORVEN_HOST: z.string().min(1).default('127.0.0.1'),
  ORVEN_PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  ORVEN_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  ORVEN_CORS_ORIGINS: csv.default([]),
  ORVEN_AUTO_MIGRATE: booleanString.default(false),
  /** Public base URL (e.g. https://cms.example.com). Used for preview and media links. */
  ORVEN_PUBLIC_URL: z.url().optional(),
  /**
   * Reverse proxies (IP addresses or CIDR ranges) whose `X-Forwarded-For` is
   * trusted for client IPs (rate limiting). Empty: no proxy is trusted.
   */
  ORVEN_TRUSTED_PROXIES: csv.default([]),
  /** Removed: trusted any peer. Only `false` is still accepted. */
  ORVEN_TRUST_PROXY: booleanString.optional(),
  /**
   * Where sign-in rate-limit counters live (D10). `postgres` is shared by every
   * instance and survives restarts; `memory` is per process and refused in production.
   */
  ORVEN_RATE_LIMIT_STORE: z.enum(['postgres', 'memory']).default('postgres'),

  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'Expected a postgres:// connection string'),
  ORVEN_DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  /** Fail a request after waiting this long for a database connection (ms). */
  ORVEN_DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(5_000),
  /** Close pooled connections idle for this long (ms). */
  ORVEN_DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(30_000),
  /** PostgreSQL statement_timeout (ms). */
  ORVEN_DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(3_600_000)
    .default(30_000),
  /** PostgreSQL lock_timeout (ms). */
  ORVEN_DATABASE_LOCK_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(10_000),
  /** PostgreSQL idle_in_transaction_session_timeout (ms). */
  ORVEN_DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(3_600_000)
    .default(60_000),
  /** Connection attempts at start-up (bounded exponential backoff) before giving up. */
  ORVEN_DATABASE_STARTUP_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  /** Force the process to exit if graceful shutdown takes longer than this (ms). */
  ORVEN_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(25_000),

  /** Bearer-token authentication for API clients. Cloud mode requires OIDC. */
  ORVEN_AUTH_MODE: z.enum(['oidc', 'local', 'none']).optional(),
  ORVEN_AUTH_AUDIENCE: z.string().min(1).default('orven-api'),
  ORVEN_OIDC_ISSUER: z.url().optional(),
  ORVEN_OIDC_JWKS_URI: z.url().optional(),
  ORVEN_LOCAL_AUTH_SECRET: secret.optional(),
  ORVEN_LOCAL_AUTH_ISSUER: z.string().min(1).default('orven-local'),
  ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION: booleanString.default(false),

  /** Session cookies with `Secure` + `__Host-` prefix. Defaults to true in production. */
  ORVEN_COOKIE_SECURE: booleanString.optional(),
  ORVEN_SESSION_IDLE_MINUTES: z.coerce
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .default(120),
  ORVEN_SESSION_ABSOLUTE_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(168),
  /** Optional one-time token the setup wizard must present (recommended for public servers). */
  ORVEN_SETUP_TOKEN: z.string().min(16, 'Must be at least 16 characters').optional(),
  /** HMAC secret for preview tokens. Required: there is no generated fallback. */
  ORVEN_PREVIEW_SECRET: secret,
  ORVEN_PREVIEW_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),

  /** Directory for uploaded media (local storage adapter). */
  ORVEN_MEDIA_DIR: z.string().min(1).default('./data/media'),
  /** Directory with the built admin SPA. Served under /admin when set. */
  ORVEN_ADMIN_DIR: z.string().min(1).optional(),
});

export type AuthConfig =
  | { mode: 'oidc'; issuer: string; audience: string; jwksUri: string | undefined }
  | { mode: 'local'; secret: string; issuer: string; audience: string }
  | { mode: 'none' };

export interface ServerConfig {
  environment: 'development' | 'test' | 'production';
  deploymentMode: DeploymentMode;
  host: string;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  corsOrigins: string[];
  autoMigrate: boolean;
  publicUrl: string | undefined;
  /** Trusted reverse proxies; see `client-ip.ts`. */
  trustedProxies: TrustedProxies;
  rateLimit: { store: 'postgres' | 'memory' };
  database: {
    url: string;
    poolMax: number;
    connectTimeoutMs: number;
    idleTimeoutMs: number;
    statementTimeoutMs: number;
    lockTimeoutMs: number;
    idleInTransactionTimeoutMs: number;
    startupAttempts: number;
  };
  shutdownTimeoutMs: number;
  auth: AuthConfig;
  sessions: {
    secureCookies: boolean;
    idleTimeoutMs: number;
    absoluteTimeoutMs: number;
  };
  setupToken: string | undefined;
  preview: { secret: string; ttlSeconds: number };
  media: { dir: string };
  adminDir: string | undefined;
}

/**
 * Parses and validates configuration from environment variables. Invalid or
 * insecure configuration aborts startup with every problem listed – there are
 * no silent fallbacks for security-relevant settings.
 */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = toValidationIssues(parsed.error.issues);
    const summary = issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new ConfigurationError(`Invalid server configuration (${summary})`, issues);
  }
  const values = parsed.data;
  const production = values.NODE_ENV === 'production';
  const cloud = values.ORVEN_DEPLOYMENT_MODE === 'cloud';
  const problem = (path: string, message: string) =>
    new ConfigurationError(`Invalid server configuration: ${path} ${message}`, [
      { path: [path], message },
    ]);

  // U1: only an explicit allowlist decides whose X-Forwarded-For is read.
  if (values.ORVEN_TRUST_PROXY === true) {
    throw problem(
      'ORVEN_TRUST_PROXY',
      'is no longer supported because it trusted any peer; list your reverse proxies in ORVEN_TRUSTED_PROXIES (IP addresses or CIDR ranges) and remove ORVEN_TRUST_PROXY',
    );
  }
  let trustedProxies: TrustedProxies;
  try {
    trustedProxies = parseTrustedProxies(values.ORVEN_TRUSTED_PROXIES);
  } catch (error) {
    if (error instanceof TrustedProxyConfigError)
      throw problem('ORVEN_TRUSTED_PROXIES', error.message);
    throw error;
  }

  // Self-hosted: sessions are the primary login; bearer tokens are optional.
  // Cloud: identity comes from the cloud IdP, so OIDC is mandatory.
  const mode =
    values.ORVEN_AUTH_MODE ??
    (cloud ? undefined : values.ORVEN_LOCAL_AUTH_SECRET ? 'local' : 'none');
  let auth: AuthConfig;
  if (mode === undefined) {
    throw problem('ORVEN_AUTH_MODE', 'must be "oidc" in cloud mode');
  } else if (mode === 'oidc') {
    if (!values.ORVEN_OIDC_ISSUER)
      throw problem('ORVEN_OIDC_ISSUER', 'is required when ORVEN_AUTH_MODE=oidc');
    if (values.ORVEN_OIDC_ISSUER.trim() === PASSWORD_ACCOUNT_ISSUER)
      throw problem('ORVEN_OIDC_ISSUER', `must not be "${PASSWORD_ACCOUNT_ISSUER}" (reserved)`);
    auth = {
      mode,
      issuer: values.ORVEN_OIDC_ISSUER,
      audience: values.ORVEN_AUTH_AUDIENCE,
      jwksUri: values.ORVEN_OIDC_JWKS_URI,
    };
  } else if (cloud) {
    throw problem('ORVEN_AUTH_MODE', 'must be "oidc" in cloud mode');
  } else if (mode === 'local') {
    if (!values.ORVEN_LOCAL_AUTH_SECRET) {
      throw problem('ORVEN_LOCAL_AUTH_SECRET', 'is required when ORVEN_AUTH_MODE=local');
    }
    // SEC-11: local tokens must never share the issuer of password accounts.
    if (values.ORVEN_LOCAL_AUTH_ISSUER.trim() === PASSWORD_ACCOUNT_ISSUER) {
      throw problem(
        'ORVEN_LOCAL_AUTH_ISSUER',
        `must not be "${PASSWORD_ACCOUNT_ISSUER}" (reserved for local password accounts)`,
      );
    }
    if (production && !values.ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION) {
      throw problem(
        'ORVEN_AUTH_MODE',
        '"local" bearer tokens are meant for development; use "none" (sessions only) or "oidc" in production, or set ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION=true',
      );
    }
    auth = {
      mode,
      secret: values.ORVEN_LOCAL_AUTH_SECRET,
      issuer: values.ORVEN_LOCAL_AUTH_ISSUER,
      audience: values.ORVEN_AUTH_AUDIENCE,
    };
  } else {
    auth = { mode: 'none' };
  }

  const secureCookies = values.ORVEN_COOKIE_SECURE ?? production;
  if (production && !secureCookies) {
    throw problem('ORVEN_COOKIE_SECURE', 'must not be false in production (HTTPS is required)');
  }
  if (values.ORVEN_SESSION_IDLE_MINUTES > values.ORVEN_SESSION_ABSOLUTE_HOURS * 60) {
    throw problem(
      'ORVEN_SESSION_IDLE_MINUTES',
      'must not exceed ORVEN_SESSION_ABSOLUTE_HOURS * 60',
    );
  }
  // D10: no silent per-process limits in production; they would not hold across replicas.
  if (production && values.ORVEN_RATE_LIMIT_STORE === 'memory') {
    throw problem(
      'ORVEN_RATE_LIMIT_STORE',
      'must be "postgres" in production: in-memory counters are per process and reset on restart',
    );
  }
  if (cloud && values.ORVEN_SETUP_TOKEN) {
    throw problem('ORVEN_SETUP_TOKEN', 'has no effect in cloud mode; remove it');
  }

  return {
    environment: values.NODE_ENV,
    deploymentMode: values.ORVEN_DEPLOYMENT_MODE,
    host: values.ORVEN_HOST,
    port: values.ORVEN_PORT,
    logLevel: values.ORVEN_LOG_LEVEL,
    corsOrigins: values.ORVEN_CORS_ORIGINS,
    autoMigrate: values.ORVEN_AUTO_MIGRATE,
    publicUrl: values.ORVEN_PUBLIC_URL?.replace(/\/+$/, ''),
    trustedProxies,
    rateLimit: { store: values.ORVEN_RATE_LIMIT_STORE },
    database: {
      url: values.DATABASE_URL,
      poolMax: values.ORVEN_DATABASE_POOL_MAX,
      connectTimeoutMs: values.ORVEN_DATABASE_CONNECT_TIMEOUT_MS,
      idleTimeoutMs: values.ORVEN_DATABASE_IDLE_TIMEOUT_MS,
      statementTimeoutMs: values.ORVEN_DATABASE_STATEMENT_TIMEOUT_MS,
      lockTimeoutMs: values.ORVEN_DATABASE_LOCK_TIMEOUT_MS,
      idleInTransactionTimeoutMs: values.ORVEN_DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS,
      startupAttempts: values.ORVEN_DATABASE_STARTUP_ATTEMPTS,
    },
    shutdownTimeoutMs: values.ORVEN_SHUTDOWN_TIMEOUT_MS,
    auth,
    sessions: {
      secureCookies,
      idleTimeoutMs: values.ORVEN_SESSION_IDLE_MINUTES * 60_000,
      absoluteTimeoutMs: values.ORVEN_SESSION_ABSOLUTE_HOURS * 3_600_000,
    },
    setupToken: values.ORVEN_SETUP_TOKEN,
    preview: {
      secret: values.ORVEN_PREVIEW_SECRET,
      ttlSeconds: values.ORVEN_PREVIEW_TTL_MINUTES * 60,
    },
    media: { dir: values.ORVEN_MEDIA_DIR },
    adminDir: values.ORVEN_ADMIN_DIR,
  };
}
