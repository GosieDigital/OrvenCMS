import { describe, expect, it } from 'vitest';
import { isRedirect, redirect } from '@tanstack/react-router';
import type { AnyRedirect } from '@tanstack/react-router';
import { safeRedirect, signInSearchSchema } from './orven';
import { signInReason, withReturnPath } from './session-redirect';

describe('safeRedirect', () => {
  it('keeps same-origin paths with query and hash', () => {
    expect(safeRedirect('/orven/content?type=blogPost#top')).toBe(
      '/orven/content?type=blogPost#top',
    );
    expect(safeRedirect('/')).toBe('/');
  });

  it('rejects everything that could leave the origin or loop', () => {
    for (const target of [
      undefined,
      42,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/\t/evil.example',
      '/%0A',
      'javascript:alert(1)',
      ' /orven',
      '/sign-in',
      '/sign-in?redirect=/x',
      `/${'a'.repeat(600)}`,
    ]) {
      const result = safeRedirect(target);
      expect(result === '/' || result === '/%0A').toBe(true);
    }
  });
});

describe('sign-in search params', () => {
  it('drops unknown reasons and sanitizes the redirect', () => {
    expect(signInSearchSchema.parse({ reason: 'expired', redirect: '//evil.example' })).toEqual({
      reason: 'expired',
      redirect: '/',
    });
    expect(signInSearchSchema.parse({ reason: '<script>', redirect: 5 })).toEqual({
      reason: undefined,
      redirect: undefined,
    });
  });
});

describe('withReturnPath', () => {
  it('adds the current page to sign-in redirects', () => {
    const next = withReturnPath(
      redirect({ to: '/sign-in', search: { reason: 'expired' } }),
      '/orven/content/123?x=1',
    );
    expect(isRedirect(next)).toBe(true);
    expect(next.options).toMatchObject({
      to: '/sign-in',
      search: { reason: 'expired', redirect: '/orven/content/123?x=1' },
    });
    expect(signInReason(next)).toBe('expired');
  });

  it('leaves other redirects alone and never forwards an external return path', () => {
    const other: AnyRedirect = redirect({ href: '/settings' });
    expect(withReturnPath(other, '/x')).toBe(other);
    expect(signInReason(other)).toBeUndefined();
    const next = withReturnPath(redirect({ to: '/sign-in' }), 'https://evil.example/');
    expect(next.options).toMatchObject({ search: { reason: 'signed-out', redirect: '/' } });
  });
});

describe('isSessionChanged', () => {
  it('recognises only redirects to /session-changed', async () => {
    const { isSessionChanged } = await import('./session-redirect');
    expect(
      isSessionChanged(redirect({ to: '/session-changed', search: { reason: 'account' } })),
    ).toBe(true);
    expect(isSessionChanged(redirect({ to: '/sign-in', search: { reason: 'expired' } }))).toBe(
      false,
    );
    expect(isSessionChanged(redirect({ to: '/' }))).toBe(false);
  });
});
