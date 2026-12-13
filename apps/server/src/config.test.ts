import { describe, expect, it } from 'vitest';
import { ConfigurationError } from '@orven/core';
import { loadConfig } from './config.js';

const base = {
  ORVEN_DEPLOYMENT_MODE: 'self-hosted',
  DATABASE_URL: 'postgres://orven:orven@localhost:5432/orven',
  ORVEN_PREVIEW_SECRET: 'a-preview-secret-of-at-least-32-chars',
};

describe('loadConfig', () => {
  it('applies secure development defaults (sessions only, no bearer tokens)', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      environment: 'development',
      deploymentMode: 'self-hosted',
      host: '127.0.0.1',
      port: 3000,
      autoMigrate: false,
      corsOrigins: [],
      auth: { mode: 'none' },
      sessions: { secureCookies: false, idleTimeoutMs: 7_200_000, absoluteTimeoutMs: 604_800_000 },
      preview: { ttlSeconds: 1800 },
      media: { dir: './data/media' },
    });
    expect(config.trustedProxies.entries).toEqual([]);
  });

  it('trusts only the reverse proxies listed in ORVEN_TRUSTED_PROXIES (U1)', () => {
    const config = loadConfig({ ...base, ORVEN_TRUSTED_PROXIES: '10.0.0.5, 2001:db8::/32' });
    expect(config.trustedProxies.entries).toEqual(['10.0.0.5/32', '2001:db8::/32']);
    expect(() => loadConfig({ ...base, ORVEN_TRUSTED_PROXIES: '10.0.0.0/33' })).toThrow(
      /ORVEN_TRUSTED_PROXIES/,
    );
    expect(() => loadConfig({ ...base, ORVEN_TRUSTED_PROXIES: '0.0.0.0/0' })).toThrow(
      /ORVEN_TRUSTED_PROXIES/,
    );
  });

  it('refuses the removed ORVEN_TRUST_PROXY=true instead of trusting any peer', () => {
    expect(() => loadConfig({ ...base, ORVEN_TRUST_PROXY: 'true' })).toThrow(
      /ORVEN_TRUST_PROXY .*ORVEN_TRUSTED_PROXIES/,
    );
    expect(() => loadConfig({ ...base, ORVEN_TRUST_PROXY: '1' })).toThrow(ConfigurationError);
    expect(loadConfig({ ...base, ORVEN_TRUST_PROXY: 'false' }).trustedProxies.entries).toEqual([]);
  });

  it('counts sign-in limits in PostgreSQL by default and refuses memory in production (D10)', () => {
    expect(loadConfig(base).rateLimit).toEqual({ store: 'postgres' });
    expect(loadConfig({ ...base, ORVEN_RATE_LIMIT_STORE: 'memory' }).rateLimit).toEqual({
      store: 'memory',
    });
    expect(() => loadConfig({ ...base, ORVEN_RATE_LIMIT_STORE: 'redis' })).toThrow(
      ConfigurationError,
    );
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        ORVEN_SETUP_TOKEN: 'a-setup-token-of-24-chars',
        ORVEN_RATE_LIMIT_STORE: 'memory',
      }),
    ).toThrow(/ORVEN_RATE_LIMIT_STORE/);
  });

  it('enables local bearer tokens in development when a secret is configured', () => {
    const config = loadConfig({
      ...base,
      ORVEN_LOCAL_AUTH_SECRET: 'a-development-secret-of-32-characters',
    });
    expect(config.auth).toMatchObject({ mode: 'local', issuer: 'orven-local' });
  });

  it('never guesses the deployment mode', () => {
    expect(() => loadConfig({ ...base, ORVEN_DEPLOYMENT_MODE: undefined })).toThrow(
      /ORVEN_DEPLOYMENT_MODE/,
    );
    expect(() => loadConfig({ ...base, ORVEN_DEPLOYMENT_MODE: 'hybrid' })).toThrow(
      ConfigurationError,
    );
  });

  it('requires a database url, a preview secret and validates values', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, ORVEN_PORT: 'eighty' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...base, ORVEN_PREVIEW_SECRET: undefined })).toThrow(
      /ORVEN_PREVIEW_SECRET/,
    );
    expect(() => loadConfig({ ...base, ORVEN_PREVIEW_SECRET: 'short' })).toThrow(
      ConfigurationError,
    );
    expect(() => loadConfig({ ...base, ORVEN_SETUP_TOKEN: 'short' })).toThrow(ConfigurationError);
    expect(() =>
      loadConfig({ ...base, ORVEN_SESSION_IDLE_MINUTES: '600', ORVEN_SESSION_ABSOLUTE_HOURS: '2' }),
    ).toThrow(/ORVEN_SESSION_IDLE_MINUTES/);
  });

  it('refuses insecure production setups', () => {
    const production = { ...base, NODE_ENV: 'production' };
    expect(loadConfig(production).sessions.secureCookies).toBe(true);
    expect(() => loadConfig({ ...production, ORVEN_COOKIE_SECURE: 'false' })).toThrow(
      /ORVEN_COOKIE_SECURE/,
    );
    expect(() =>
      loadConfig({
        ...production,
        ORVEN_AUTH_MODE: 'local',
        ORVEN_LOCAL_AUTH_SECRET: 'a-development-secret-of-32-characters',
      }),
    ).toThrow(/development/);
    expect(() => loadConfig({ ...production, ORVEN_AUTH_MODE: 'oidc' })).toThrow(
      /ORVEN_OIDC_ISSUER/,
    );
  });

  it('requires OIDC in cloud mode and rejects self-hosted-only settings', () => {
    const cloud = { ...base, ORVEN_DEPLOYMENT_MODE: 'cloud' };
    expect(() => loadConfig(cloud)).toThrow(/must be "oidc" in cloud mode/);
    expect(() =>
      loadConfig({
        ...cloud,
        ORVEN_AUTH_MODE: 'local',
        ORVEN_LOCAL_AUTH_SECRET: 'a-development-secret-of-32-characters',
      }),
    ).toThrow(/cloud mode/);
    expect(() =>
      loadConfig({
        ...cloud,
        ORVEN_AUTH_MODE: 'oidc',
        ORVEN_OIDC_ISSUER: 'https://idp.example.com',
        ORVEN_SETUP_TOKEN: 'a-setup-token-123456',
      }),
    ).toThrow(/ORVEN_SETUP_TOKEN/);
  });

  it('SEC-11: refuses the issuer reserved for local password accounts', () => {
    expect(() =>
      loadConfig({
        ...base,
        ORVEN_LOCAL_AUTH_SECRET: 'a-development-secret-of-32-characters',
        ORVEN_LOCAL_AUTH_ISSUER: 'orven:local',
      }),
    ).toThrow(/ORVEN_LOCAL_AUTH_ISSUER/);
    expect(() =>
      loadConfig({ ...base, ORVEN_AUTH_MODE: 'oidc', ORVEN_OIDC_ISSUER: 'orven:local' }),
    ).toThrow(/ORVEN_OIDC_ISSUER/);
  });

  it('accepts OIDC configuration', () => {
    const config = loadConfig({
      ...base,
      ORVEN_DEPLOYMENT_MODE: 'cloud',
      NODE_ENV: 'production',
      ORVEN_AUTH_MODE: 'oidc',
      ORVEN_OIDC_ISSUER: 'https://idp.example.com/realms/orven',
      ORVEN_CORS_ORIGINS: 'https://admin.example.com, https://www.example.com',
      ORVEN_PUBLIC_URL: 'https://cms.example.com/',
    });
    expect(config.auth).toEqual({
      mode: 'oidc',
      issuer: 'https://idp.example.com/realms/orven',
      audience: 'orven-api',
      jwksUri: undefined,
    });
    expect(config.publicUrl).toBe('https://cms.example.com');
    expect(config.corsOrigins).toEqual(['https://admin.example.com', 'https://www.example.com']);
  });
});
