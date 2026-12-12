import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, generateNonce } from './csp';

const NONCE = '0123456789abcdef0123456789abcdef';

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

describe('buildContentSecurityPolicy', () => {
  it('emits exactly the documented directives', () => {
    const policy = directives(buildContentSecurityPolicy({ nonce: NONCE }));
    expect(Object.fromEntries(policy)).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'self'", `'nonce-${NONCE}'`],
      'style-src': ["'self'", `'nonce-${NONCE}'`],
      'style-src-attr': ["'unsafe-inline'"],
      'img-src': ["'self'", 'blob:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'manifest-src': ["'self'"],
      'base-uri': ["'none'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'object-src': ["'none'"],
    });
  });

  it('never allows inline or eval script, wildcards or data: URLs', () => {
    const policy = buildContentSecurityPolicy({
      nonce: NONCE,
      imageOrigins: ['https://cms.example.com'],
    });
    const scripts = directives(policy).get('script-src') ?? [];
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(policy).not.toMatch(/\*/);
    expect(policy).not.toContain('data:');
    expect(directives(policy).get('img-src')).toEqual([
      "'self'",
      'blob:',
      'https://cms.example.com',
    ]);
  });

  it('refuses a nonce or origin that could add sources or directives', () => {
    expect(() => buildContentSecurityPolicy({ nonce: 'short' })).toThrow('nonce');
    expect(() => buildContentSecurityPolicy({ nonce: `${NONCE}; script-src *` })).toThrow('nonce');
    for (const origin of [
      'https://a.example.com; script-src *',
      'https://*.example.com',
      'https://a.example.com/path',
      'data:',
      "'unsafe-inline'",
    ]) {
      expect(() => buildContentSecurityPolicy({ nonce: NONCE, imageOrigins: [origin] })).toThrow(
        'origin',
      );
    }
  });
});

describe('generateNonce', () => {
  it('returns 128 random bits in hex, different every time', () => {
    const nonces = new Set(Array.from({ length: 50 }, generateNonce));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{32}$/);
  });
});
