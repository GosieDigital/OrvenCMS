import { describe, expect, it } from 'vitest';
import { ConfigurationError, isProductionRuntime, loadShowcaseConfig } from './config.server';

const connected = (env: Record<string, string | undefined>) =>
  loadShowcaseConfig({ ORVEN_SHOWCASE_MODE: 'connected', ...env });

function problemsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigurationError) return error.problems;
    throw error;
  }
  throw new Error('expected a ConfigurationError');
}

describe('loadShowcaseConfig in production (fail closed)', () => {
  const prod = (env: Record<string, string | undefined>) =>
    loadShowcaseConfig(env, { production: true });

  it('refuses to start without an explicit mode, instead of falling back to the demo', () => {
    const expected = ['ORVEN_SHOWCASE_MODE must be set in production (one of demo, connected).'];
    expect(problemsOf(() => prod({}))).toEqual(expected);
    expect(problemsOf(() => prod({ ORVEN_SHOWCASE_MODE: '' }))).toEqual(expected);
    expect(problemsOf(() => prod({ ORVEN_SHOWCASE_MODE: '   ' }))).toEqual(expected);
    // Connected settings without the mode are not taken as a choice of mode either.
    expect(problemsOf(() => prod({ ORVEN_API_URL: 'https://cms.example.com' }))).toEqual(expected);
  });

  it('refuses invalid modes', () => {
    for (const mode of ['live', 'Demo', ' demo', 'true']) {
      expect(problemsOf(() => prod({ ORVEN_SHOWCASE_MODE: mode }))).toEqual([
        'ORVEN_SHOWCASE_MODE must be one of demo, connected.',
      ]);
    }
  });

  it('accepts an explicit connected mode', () => {
    expect(
      prod({ ORVEN_SHOWCASE_MODE: 'connected', ORVEN_API_URL: 'https://cms.example.com' }),
    ).toMatchObject({ mode: 'connected', apiUrl: 'https://cms.example.com', cookieSecure: true });
  });

  it('accepts an explicit demo: the operator chose it', () => {
    expect(prod({ ORVEN_SHOWCASE_MODE: 'demo' })).toEqual({ mode: 'demo' });
  });

  it('treats NODE_ENV=production as production when no option is given', () => {
    expect(problemsOf(() => loadShowcaseConfig({ NODE_ENV: 'production' }))).toEqual([
      'ORVEN_SHOWCASE_MODE must be set in production (one of demo, connected).',
    ]);
    expect(isProductionRuntime({ NODE_ENV: 'production' })).toBe(true);
    // Vitest runs a development build, so only NODE_ENV can make it production here.
    expect(isProductionRuntime({ NODE_ENV: 'test' })).toBe(false);
  });
});

describe('loadShowcaseConfig', () => {
  it('defaults to the demo outside production, which needs no credentials', () => {
    expect(loadShowcaseConfig({})).toEqual({ mode: 'demo' });
    expect(loadShowcaseConfig({ ORVEN_SHOWCASE_MODE: '  ' })).toEqual({ mode: 'demo' });
    // Connected settings alone never switch the mode.
    expect(loadShowcaseConfig({ ORVEN_API_URL: 'https://cms.example.com' })).toEqual({
      mode: 'demo',
    });
  });

  it('rejects unknown modes', () => {
    expect(problemsOf(() => loadShowcaseConfig({ ORVEN_SHOWCASE_MODE: 'live' }))).toEqual([
      'ORVEN_SHOWCASE_MODE must be one of demo, connected.',
    ]);
  });

  it('parses a connected configuration with secure cookies by default', () => {
    const config = connected({
      ORVEN_API_URL: 'https://cms.example.com/',
      ORVEN_ORGANIZATION_ID: '01a26785-a149-7410-bb02-cf760e78d3a2',
      ORVEN_LOCALE: 'en-GB',
    });
    expect(config).toMatchObject({
      mode: 'connected',
      apiUrl: 'https://cms.example.com',
      cookieSecure: true,
      signInLimit: { limit: 5, windowMs: 900_000 },
      defaultOrganizationId: '01a26785-a149-7410-bb02-cf760e78d3a2',
      locale: 'en-GB',
    });
    // No proxy is trusted unless listed.
    if (config.mode !== 'connected') throw new Error('expected connected mode');
    expect(config.trustedProxies.entries).toEqual([]);
  });

  it('treats blank optional values as absent', () => {
    const config = connected({
      ORVEN_API_URL: 'http://localhost:4000',
      ORVEN_ORGANIZATION_ID: '',
      ORVEN_LOCALE: ' ',
      ORVEN_SHOWCASE_COOKIE_SECURE: '',
    });
    expect(config).toMatchObject({
      defaultOrganizationId: undefined,
      locale: undefined,
      cookieSecure: true,
    });
  });

  it('refuses a shared ORVEN_TOKEN: every user signs in with their own account', () => {
    const secret = 'eyJhbGciOiJIUzI1NiJ9.shared-token';
    const problems = problemsOf(() =>
      connected({ ORVEN_API_URL: 'https://cms.example.com', ORVEN_TOKEN: secret }),
    );
    expect(problems).toEqual([expect.stringContaining('ORVEN_TOKEN is no longer used')]);
    expect(problems.join(' ')).not.toContain(secret);
  });

  it('allows insecure cookies for plain-HTTP development only', () => {
    expect(
      connected({ ORVEN_API_URL: 'http://localhost:4000', ORVEN_SHOWCASE_COOKIE_SECURE: 'false' }),
    ).toMatchObject({ cookieSecure: false });
    expect(
      problemsOf(() =>
        connected({
          ORVEN_API_URL: 'https://cms.example.com',
          ORVEN_SHOWCASE_COOKIE_SECURE: 'false',
          NODE_ENV: 'production',
        }),
      ),
    ).toEqual([expect.stringContaining('must not be false in production')]);
    // A production build counts as production even without NODE_ENV.
    expect(
      problemsOf(() =>
        loadShowcaseConfig(
          {
            ORVEN_SHOWCASE_MODE: 'connected',
            ORVEN_API_URL: 'https://cms.example.com',
            ORVEN_SHOWCASE_COOKIE_SECURE: 'false',
          },
          { production: true },
        ),
      ),
    ).toEqual([expect.stringContaining('must not be false in production')]);
    expect(
      problemsOf(() =>
        connected({ ORVEN_API_URL: 'https://x.test', ORVEN_SHOWCASE_COOKIE_SECURE: 'yes' }),
      ),
    ).toEqual(['ORVEN_SHOWCASE_COOKIE_SECURE must be true or false.']);
  });

  it('parses the trusted proxy allowlist', () => {
    const config = connected({
      ORVEN_API_URL: 'https://x.test',
      ORVEN_SHOWCASE_TRUSTED_PROXIES: ' 127.0.0.1, ::1 ,10.0.0.0/8',
    });
    if (config.mode !== 'connected') throw new Error('expected connected mode');
    expect(config.trustedProxies.entries).toEqual(['127.0.0.1/32', '::1/128', '10.0.0.0/8']);
  });

  it('refuses invalid or trust-everything proxy entries, naming the variable', () => {
    for (const value of ['10.0.0.0/0', 'proxy.internal', '10.0.0.1:80', '10.0.0.0/33']) {
      const problems = problemsOf(() =>
        connected({ ORVEN_API_URL: 'https://x.test', ORVEN_SHOWCASE_TRUSTED_PROXIES: value }),
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^ORVEN_SHOWCASE_TRUSTED_PROXIES: invalid trusted proxy/);
    }
  });

  it('allows images from the API origin and the listed media origins (CSP img-src)', () => {
    const config = connected({
      ORVEN_API_URL: 'https://cms.example.com/base/',
      ORVEN_SHOWCASE_MEDIA_ORIGINS: ' https://media.example.com/, https://cms.example.com',
    });
    if (config.mode !== 'connected') throw new Error('expected connected mode');
    expect(config.mediaOrigins).toEqual(['https://cms.example.com', 'https://media.example.com']);
    const plain = connected({ ORVEN_API_URL: 'http://localhost:4000' });
    expect(plain).toMatchObject({ mediaOrigins: ['http://localhost:4000'] });
  });

  it('refuses media origins that are not bare origins, and http:// ones in production', () => {
    for (const value of [
      'https://*.example.com',
      'https://media.example.com/path',
      'https://media.example.com; script-src *',
      'data:',
      'ftp://media.example.com',
      'media.example.com',
      Array.from({ length: 11 }, (_, i) => `https://m${i}.example.com`).join(','),
    ]) {
      expect(
        problemsOf(() =>
          connected({ ORVEN_API_URL: 'https://x.test', ORVEN_SHOWCASE_MEDIA_ORIGINS: value }),
        ),
      ).toEqual([expect.stringMatching(/^ORVEN_SHOWCASE_MEDIA_ORIGINS must list origins/)]);
    }
    expect(
      problemsOf(() =>
        loadShowcaseConfig(
          {
            ORVEN_SHOWCASE_MODE: 'connected',
            ORVEN_API_URL: 'https://x.test',
            ORVEN_SHOWCASE_MEDIA_ORIGINS: 'http://media.example.com',
          },
          { production: true },
        ),
      ),
    ).toEqual(['ORVEN_SHOWCASE_MEDIA_ORIGINS must use https:// in production.']);
  });

  it('refuses ORVEN_SHOWCASE_TRUST_PROXY=true instead of trusting every peer', () => {
    expect(
      problemsOf(() =>
        connected({ ORVEN_API_URL: 'https://x.test', ORVEN_SHOWCASE_TRUST_PROXY: 'true' }),
      ),
    ).toEqual([
      'ORVEN_SHOWCASE_TRUST_PROXY is no longer supported. List your reverse proxies in ' +
        'ORVEN_SHOWCASE_TRUSTED_PROXIES (IP addresses or CIDR ranges) instead.',
    ]);
    // The old default stays harmless.
    expect(
      connected({ ORVEN_API_URL: 'https://x.test', ORVEN_SHOWCASE_TRUST_PROXY: 'false' }),
    ).toMatchObject({ mode: 'connected' });
  });

  it('parses the sign-in pre-limit and refuses values outside the bounds', () => {
    expect(
      connected({
        ORVEN_API_URL: 'https://x.test',
        ORVEN_SHOWCASE_SIGNIN_LIMIT: '20',
        ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS: '60',
      }),
    ).toMatchObject({ signInLimit: { limit: 20, windowMs: 60_000 } });
    for (const [name, value] of [
      ['ORVEN_SHOWCASE_SIGNIN_LIMIT', '0'],
      ['ORVEN_SHOWCASE_SIGNIN_LIMIT', '1001'],
      ['ORVEN_SHOWCASE_SIGNIN_LIMIT', '2.5'],
      ['ORVEN_SHOWCASE_SIGNIN_LIMIT', 'unlimited'],
      ['ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS', '59'],
      ['ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS', '86401'],
    ] as const) {
      const problems = problemsOf(() =>
        connected({ ORVEN_API_URL: 'https://x.test', [name]: value }),
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(name);
    }
  });

  it('reports every problem and refuses an API URL that ends in /v1', () => {
    const problems = problemsOf(() =>
      connected({
        ORVEN_API_URL: 'ftp://cms.example.com',
        ORVEN_ORGANIZATION_ID: 'not-a-uuid',
        ORVEN_LOCALE: 'German',
      }),
    );
    expect(problems).toContain('ORVEN_API_URL must be an http(s) URL.');
    expect(problems).toContain('ORVEN_ORGANIZATION_ID must be a UUID.');
    expect(problemsOf(() => connected({ ORVEN_API_URL: 'https://cms.example.com/v1' }))).toEqual([
      'ORVEN_API_URL must not end with /v1.',
    ]);
  });
});
