import { describe, expect, it } from 'vitest';
import { InvalidStateError } from '@orven/core';
import { canTransition, resolveLocalized, transitionPublication } from './index.js';

describe('publication workflow', () => {
  const now = new Date('2026-05-01T12:00:00Z');

  it('allows the documented transitions', () => {
    expect(canTransition('draft', 'published')).toBe(true);
    expect(canTransition('published', 'archived')).toBe(true);
    expect(canTransition('archived', 'published')).toBe(false);
  });

  it('stamps publishedAt on publish and keeps it on unpublish', () => {
    const published = transitionPublication(
      { status: 'draft', publishedAt: null },
      'published',
      now,
    );
    expect(published).toEqual({ status: 'published', publishedAt: now });
    const unpublished = transitionPublication(published, 'draft', new Date());
    expect(unpublished.publishedAt).toEqual(now);
  });

  it('rejects invalid transitions', () => {
    expect(() =>
      transitionPublication({ status: 'archived', publishedAt: null }, 'published', now),
    ).toThrow(InvalidStateError);
  });
});

describe('resolveLocalized', () => {
  it('falls back from region to language to fallback locale', () => {
    const value = { de: 'Schnitzel', en: 'Schnitzel (veal)' };
    expect(resolveLocalized(value, 'de-AT')).toBe('Schnitzel');
    expect(resolveLocalized(value, 'fr', 'en')).toBe('Schnitzel (veal)');
    expect(resolveLocalized(value, 'fr')).toBeUndefined();
  });
});
