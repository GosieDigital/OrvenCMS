import { describe, expect, it } from 'vitest';
import { InvalidStateError, ValidationError } from '@orven/core';
import {
  canTransition,
  defineContentType,
  resolveLocalized,
  transitionPublication,
  validateEntry,
} from './index.js';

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

describe('content types', () => {
  const article = defineContentType({
    name: 'newsArticle',
    label: 'News article',
    fields: [
      { name: 'title', type: 'text', required: true, localized: true },
      { name: 'rating', type: 'number', integer: true, min: 1, max: 5 },
      { name: 'tags', type: 'select', options: ['seasonal', 'event'], multiple: true },
      { name: 'cover', type: 'media' },
    ],
  });

  it('applies defaults to field definitions', () => {
    expect(article.fields[1]).toMatchObject({ required: false, localized: false, integer: true });
  });

  it('validates entries against the compiled schema', () => {
    expect(
      validateEntry(article, {
        title: { en: 'Spring menu', de: 'Frühlingskarte' },
        tags: ['seasonal'],
      }),
    ).toEqual({ title: { en: 'Spring menu', de: 'Frühlingskarte' }, tags: ['seasonal'] });
  });

  it('rejects unknown fields, wrong types and invalid locales', () => {
    expect(() => validateEntry(article, { title: { en: 'x' }, unknown: 1 })).toThrow(
      ValidationError,
    );
    expect(() => validateEntry(article, { title: { en: 'x' }, rating: 7 })).toThrow(
      ValidationError,
    );
    expect(() => validateEntry(article, { title: { english: 'x' } })).toThrow(ValidationError);
    expect(() => validateEntry(article, {})).toThrow(ValidationError);
  });

  it('rejects duplicate field names', () => {
    expect(() =>
      defineContentType({
        name: 'broken',
        label: 'Broken',
        fields: [
          { name: 'title', type: 'text' },
          { name: 'title', type: 'boolean' },
        ],
      }),
    ).toThrow(ValidationError);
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
