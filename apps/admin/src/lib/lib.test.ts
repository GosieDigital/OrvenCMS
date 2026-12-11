import { OrvenApiError } from '@orven/sdk';
import { describe, expect, it } from 'vitest';
import { describeError, isSessionExpiry, isStaleRevision } from './api';
import {
  formatAddress,
  formatBytes,
  formatMoney,
  humanize,
  parseAmountToMinor,
  slugify,
} from './format';
import { passwordHints, passwordStrength } from './password';
import { href, matchRoute, toAppPath } from './router';

describe('router', () => {
  it('matches static and parameterized routes and normalizes trailing slashes', () => {
    expect(matchRoute('/')).toEqual({ name: 'dashboard', params: {} });
    expect(matchRoute('/dishes/')).toEqual({ name: 'dishes', params: {} });
    expect(matchRoute('/content/page')).toEqual({
      name: 'contentType',
      params: { type: 'page' },
    });
    expect(matchRoute('/content/page/0190-abc')).toEqual({
      name: 'entry',
      params: { type: 'page', entryId: '0190-abc' },
    });
    expect(matchRoute('/unknown')).toBeNull();
    expect(matchRoute('/content/page/1/extra')).toBeNull();
  });

  it('maps between browser paths and app paths under the deployment base', () => {
    expect(toAppPath('/admin/', '/admin')).toBe('/');
    expect(toAppPath('/admin', '/admin')).toBe('/');
    expect(toAppPath('/admin/content/page', '/admin')).toBe('/content/page');
    expect(toAppPath('/dishes/', '')).toBe('/dishes');
    expect(href('/media', '/admin')).toBe('/admin/media');
    expect(href('/', '')).toBe('/');
  });
});

describe('format helpers', () => {
  it('formats money from minor units', () => {
    expect(formatMoney({ amountMinor: 1450, currency: 'EUR' }, 'en')).toBe('€14.50');
    expect(formatMoney(null)).toBe('—');
  });

  it('parses decimal amounts', () => {
    expect(parseAmountToMinor('12,50')).toBe(1250);
    expect(parseAmountToMinor('7')).toBe(700);
    expect(parseAmountToMinor('1.234')).toBeNull();
    expect(parseAmountToMinor('abc')).toBeNull();
  });

  it('formats addresses, labels, sizes and slugs', () => {
    expect(
      formatAddress({
        line1: 'Ring 1',
        line2: null,
        postalCode: '1010',
        city: 'Wien',
        region: null,
        countryCode: 'AT',
      }),
    ).toBe('Ring 1, 1010 Wien, AT');
    expect(humanize('gluten-free')).toBe('Gluten free');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(slugify('  Café Über Straße 12! ')).toBe('cafe-uber-strasse-12');
    expect(slugify('---')).toBe('');
  });
});

describe('password hints', () => {
  it('mirrors the server policy as guidance', () => {
    expect(passwordHints('short').every((hint) => hint.met)).toBe(false);
    expect(
      passwordHints('a long and unique passphrase', ['Maria', 'maria@example.com']).every(
        (hint) => hint.met,
      ),
    ).toBe(true);
    const personal = passwordHints('maria-loves-pasta-2026', ['Maria Rossi', 'maria']);
    expect(personal.find((hint) => hint.label.includes('name'))?.met).toBe(false);
    expect(passwordStrength('aaaaaaaaaaaaaaa')).toBe('weak');
    expect(passwordStrength('a long and unique passphrase')).toBe('strong');
  });
});

describe('api error helpers', () => {
  const problem = (status: number, code: string, detail: string) =>
    new OrvenApiError(status, { type: 't', title: 't', status, code, detail }, detail);

  it('treats 401s outside the auth endpoints as an expired session', () => {
    const unauthorized = problem(401, 'unauthenticated', 'Authentication required');
    expect(isSessionExpiry(unauthorized, { method: 'GET', path: '/v1/organizations' })).toBe(true);
    expect(isSessionExpiry(unauthorized, { method: 'POST', path: '/v1/auth/login' })).toBe(false);
    expect(isSessionExpiry(unauthorized, { method: 'GET', path: '/v1/auth/session' })).toBe(false);
    expect(isSessionExpiry(unauthorized, { method: 'POST', path: '/v1/auth/password' })).toBe(
      false,
    );
    const forbidden = problem(403, 'forbidden', 'Missing permission');
    expect(isSessionExpiry(forbidden, { method: 'GET', path: '/v1/organizations' })).toBe(false);
  });

  it('recognizes stale revisions but not other conflicts', () => {
    expect(
      isStaleRevision(problem(409, 'conflict', 'The entry was changed by someone else; reload')),
    ).toBe(true);
    expect(isStaleRevision(problem(409, 'conflict', 'Slug "home" is already in use'))).toBe(false);
    expect(isStaleRevision(problem(409, 'invalid_state', 'The entry is not published'))).toBe(
      false,
    );
  });

  it('describes errors for people', () => {
    const invalid = new OrvenApiError(
      400,
      {
        type: 't',
        title: 'Bad Request',
        status: 400,
        code: 'validation_failed',
        detail: 'Invalid page content',
        issues: [{ path: ['layout', 0, 'data', 'heading'], message: 'Required' }],
      },
      'x',
    );
    expect(describeError(invalid)).toBe('Invalid page content · layout.0.data.heading: Required');
    expect(describeError(problem(429, 'too_many_requests', 'Slow down'))).toMatch(/Too many/);
    expect(describeError(new TypeError('Failed to fetch'))).toMatch(/not reachable/);
  });
});
