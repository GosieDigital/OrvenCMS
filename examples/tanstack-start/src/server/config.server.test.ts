import { describe, expect, it } from 'vitest';
import { ConfigurationError, loadShowcaseConfig } from './config.server';

const TOKEN = 'abcdefghijklmnop0123456789';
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

describe('loadShowcaseConfig', () => {
  it('defaults to the demo, which needs no credentials', () => {
    expect(loadShowcaseConfig({})).toEqual({ mode: 'demo' });
    expect(loadShowcaseConfig({ ORVEN_SHOWCASE_MODE: '  ' })).toEqual({ mode: 'demo' });
    // Connected settings alone never switch the mode.
    expect(
      loadShowcaseConfig({ ORVEN_API_URL: 'https://cms.example.com', ORVEN_TOKEN: TOKEN }),
    ).toEqual({ mode: 'demo' });
  });

  it('rejects unknown modes', () => {
    expect(problemsOf(() => loadShowcaseConfig({ ORVEN_SHOWCASE_MODE: 'live' }))).toEqual([
      'ORVEN_SHOWCASE_MODE must be one of demo, connected.',
    ]);
  });

  it('parses a connected configuration and trims the trailing slash', () => {
    expect(
      connected({
        ORVEN_API_URL: 'https://cms.example.com/',
        ORVEN_TOKEN: TOKEN,
        ORVEN_ORGANIZATION_ID: '01a26785-a149-7410-bb02-cf760e78d3a2',
        ORVEN_LOCALE: 'en-GB',
      }),
    ).toEqual({
      mode: 'connected',
      apiUrl: 'https://cms.example.com',
      token: TOKEN,
      defaultOrganizationId: '01a26785-a149-7410-bb02-cf760e78d3a2',
      locale: 'en-GB',
    });
  });

  it('treats blank optional values as absent', () => {
    const config = connected({
      ORVEN_API_URL: 'http://localhost:4000',
      ORVEN_TOKEN: TOKEN,
      ORVEN_ORGANIZATION_ID: '',
      ORVEN_LOCALE: ' ',
    });
    expect(config).toMatchObject({ defaultOrganizationId: undefined, locale: undefined });
  });

  it('reports every problem without echoing secret values', () => {
    const secret = 'short token';
    const problems = problemsOf(() =>
      connected({
        ORVEN_API_URL: 'ftp://cms.example.com',
        ORVEN_TOKEN: secret,
        ORVEN_ORGANIZATION_ID: 'not-a-uuid',
        ORVEN_LOCALE: 'German',
      }),
    );
    expect(problems.join(' ')).not.toContain(secret);
    expect(problems).toContain('ORVEN_API_URL must be an http(s) URL.');
    expect(problems).toContain('ORVEN_ORGANIZATION_ID must be a UUID.');
  });

  it('requires a token and refuses an API URL that already ends in /v1', () => {
    const problems = problemsOf(() => connected({ ORVEN_API_URL: 'https://cms.example.com/v1' }));
    expect(problems).toContain('ORVEN_API_URL must not end with /v1.');
    expect(problems).toContain('ORVEN_TOKEN is required in connected mode.');
    expect(
      problemsOf(() => connected({ ORVEN_API_URL: 'https://x.test', ORVEN_TOKEN: `${TOKEN} x` })),
    ).toEqual(['ORVEN_TOKEN must not contain whitespace.']);
  });
});
