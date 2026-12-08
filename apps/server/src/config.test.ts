import { describe, expect, it } from 'vitest';
import { ConfigurationError } from '@orven/core';
import { loadConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgres://orven:orven@localhost:5432/orven',
  ORVEN_LOCAL_AUTH_SECRET: 'a-development-secret-of-32-characters',
};

describe('loadConfig', () => {
  it('applies secure development defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      environment: 'development',
      host: '127.0.0.1',
      port: 3000,
      autoMigrate: false,
      corsOrigins: [],
      auth: { mode: 'local', issuer: 'orven-local', audience: 'orven-api' },
    });
  });

  it('requires a database url and validates values', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, ORVEN_PORT: 'eighty' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, ORVEN_LOCAL_AUTH_SECRET: 'short' })).toThrow(
      ConfigurationError,
    );
  });

  it('refuses insecure production setups', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/must be set explicitly/);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', ORVEN_AUTH_MODE: 'local' })).toThrow(
      /development/,
    );
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', ORVEN_AUTH_MODE: 'oidc' })).toThrow(
      /ORVEN_OIDC_ISSUER/,
    );
  });

  it('accepts OIDC configuration', () => {
    const config = loadConfig({
      DATABASE_URL: base.DATABASE_URL,
      NODE_ENV: 'production',
      ORVEN_AUTH_MODE: 'oidc',
      ORVEN_OIDC_ISSUER: 'https://idp.example.com/realms/orven',
      ORVEN_CORS_ORIGINS: 'https://admin.example.com, https://www.example.com',
    });
    expect(config.auth).toEqual({
      mode: 'oidc',
      issuer: 'https://idp.example.com/realms/orven',
      audience: 'orven-api',
      jwksUri: undefined,
    });
    expect(config.corsOrigins).toEqual(['https://admin.example.com', 'https://www.example.com']);
  });
});
