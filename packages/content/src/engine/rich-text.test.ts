import { describe, expect, it } from 'vitest';
import { SAFE_URL_PATTERN } from './rich-text.js';

describe('SAFE_URL_PATTERN', () => {
  it.each([
    'https://example.com/menu?day=1#top',
    'http://example.com',
    'mailto:info@example.com',
    'tel:+4930123456',
    '/menu',
    '/',
    '#opening-hours',
  ])('accepts %s', (url) => {
    expect(SAFE_URL_PATTERN.test(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    'https://example.com/a b',
    'https://example.com\\@evil.com',
    'menu',
  ])('rejects %j', (url) => {
    expect(SAFE_URL_PATTERN.test(url)).toBe(false);
  });
});
