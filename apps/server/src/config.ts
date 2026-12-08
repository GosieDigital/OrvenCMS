import { ConfigurationError, toValidationIssues } from '@orven/core';
import { LOG_LEVELS } from '@orven/logger';
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  ORVEN_HOST: z.string().min(1).default('127.0.0.1'),
  ORVEN_PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  ORVEN_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  ORVEN_CORS_ORIGINS: csv.default([]),
  ORVEN_AUTO_MIGRATE: booleanString.default(false),

  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'Expected a postgres:// connection string'),
  ORVEN_DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),

  ORVEN_AUTH_MODE: z.enum(['oidc', 'local']).optional(),
  ORVEN_AUTH_AUDIENCE: z.string().min(1).default('orven-api'),
  ORVEN_OIDC_ISSUER: z.url().optional(),
  ORVEN_OIDC_JWKS_URI: z.url().optional(),
  ORVEN_LOCAL_AUTH_SECRET: z.string().min(32, 'Must be at least 32 characters').optional(),
  ORVEN_LOCAL_AUTH_ISSUER: z.string().min(1).default('orven-local'),
  ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION: booleanString.default(false),
});

export type AuthConfig =
  | { mode: 'oidc'; issuer: string; audience: string; jwksUri: string | undefined }
  | { mode: 'local'; secret: string; issuer: string; audience: string };

export interface ServerConfig {
  environment: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  corsOrigins: string[];
  autoMigrate: boolean;
  database: { url: string; poolMax: number };
  auth: AuthConfig;
}

/**
 * Parses and validates configuration from environment variables. Invalid or
 * insecure configuration aborts startup with every problem listed – there are
 * no silent fallbacks for security-relevant settings.
 */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigurationError(
      'Invalid server configuration',
      toValidationIssues(parsed.error.issues),
    );
  }
  const values = parsed.data;
  const production = values.NODE_ENV === 'production';
  const mode = values.ORVEN_AUTH_MODE ?? (production ? undefined : 'local');
  const problem = (path: string, message: string) =>
    new ConfigurationError(`Invalid server configuration: ${path} ${message}`, [
      { path: [path], message },
    ]);

  let auth: AuthConfig;
  if (mode === undefined) {
    throw problem('ORVEN_AUTH_MODE', 'must be set explicitly in production ("oidc" or "local")');
  } else if (mode === 'oidc') {
    if (!values.ORVEN_OIDC_ISSUER)
      throw problem('ORVEN_OIDC_ISSUER', 'is required when ORVEN_AUTH_MODE=oidc');
    auth = {
      mode,
      issuer: values.ORVEN_OIDC_ISSUER,
      audience: values.ORVEN_AUTH_AUDIENCE,
      jwksUri: values.ORVEN_OIDC_JWKS_URI,
    };
  } else {
    if (!values.ORVEN_LOCAL_AUTH_SECRET) {
      throw problem('ORVEN_LOCAL_AUTH_SECRET', 'is required when ORVEN_AUTH_MODE=local');
    }
    if (production && !values.ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION) {
      throw problem(
        'ORVEN_AUTH_MODE',
        '"local" is meant for development; use "oidc" in production or set ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION=true',
      );
    }
    auth = {
      mode,
      secret: values.ORVEN_LOCAL_AUTH_SECRET,
      issuer: values.ORVEN_LOCAL_AUTH_ISSUER,
      audience: values.ORVEN_AUTH_AUDIENCE,
    };
  }

  return {
    environment: values.NODE_ENV,
    host: values.ORVEN_HOST,
    port: values.ORVEN_PORT,
    logLevel: values.ORVEN_LOG_LEVEL,
    corsOrigins: values.ORVEN_CORS_ORIGINS,
    autoMigrate: values.ORVEN_AUTO_MIGRATE,
    database: { url: values.DATABASE_URL, poolMax: values.ORVEN_DATABASE_POOL_MAX },
    auth,
  };
}
