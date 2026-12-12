import { describe, expect, it } from 'vitest';
import type { ContentEntryDto, JsonObject } from '@orven/sdk';
import type { ConnectedDraft } from '../../lib/orven';
import { draftToData, entryToConnected } from './content-mapping';

const body = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', children: [{ text }] }],
});

const entry = (data: JsonObject, over: Partial<ContentEntryDto> = {}): ContentEntryDto => ({
  id: 'e1',
  organizationId: 'o1',
  brandId: null,
  locationId: null,
  contentType: 'blogPost',
  documentId: 'd1',
  locale: 'de',
  template: null,
  title: 'Hello',
  slug: 'hello',
  data,
  schemaVersion: 1,
  revision: 3,
  status: 'draft',
  publishedRevision: null,
  publishedSlug: null,
  publishedAt: null,
  hasUnpublishedChanges: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const draft = (over: Partial<ConnectedDraft> = {}): ConnectedDraft => ({
  title: 'Hello',
  slug: 'hello',
  excerpt: '',
  body: 'Text',
  coverImageId: null,
  seoTitle: '',
  seoDescription: '',
  ...over,
});

describe('entryToConnected', () => {
  it('maps a blog post and lists the fields it does not edit', () => {
    const result = entryToConnected(
      entry({
        excerpt: 'Short',
        body: body('Text'),
        coverImage: { id: 'm1', alt: 'A' },
        related: [{ id: 'x' }],
        seo: { metaTitle: 'T', metaDescription: 'D', canonicalUrl: 'https://a.test' },
      }),
      true,
    );
    expect(result.draft).toEqual({
      title: 'Hello',
      slug: 'hello',
      excerpt: 'Short',
      body: 'Text',
      coverImageId: 'm1',
      seoTitle: 'T',
      seoDescription: 'D',
    });
    expect(result.preservedFields).toEqual(['related', 'seo.canonicalUrl']);
    expect(result.bodyLossy).toEqual([]);
  });

  it('keeps types it cannot edit as title and slug only', () => {
    const result = entryToConnected(entry({ layout: [] }, { contentType: 'page' }), false);
    expect(result.draft).toBeNull();
    expect(result.preservedFields).toEqual(['layout']);
  });

  it('flags formatting Markdown cannot express', () => {
    const underlined = {
      type: 'doc',
      content: [{ type: 'paragraph', children: [{ text: 'u', marks: ['underline'] }] }],
    };
    expect(entryToConnected(entry({ body: underlined }), true).bodyLossy.length).toBeGreaterThan(0);
  });
});

describe('draftToData', () => {
  it('keeps every field it does not edit', () => {
    const previous: JsonObject = {
      body: body('Old'),
      related: [{ id: 'x' }],
      coverImage: { id: 'm1', alt: 'Kept alt' },
      seo: { metaTitle: 'Old', noIndex: true },
    };
    const result = draftToData(
      draft({ body: 'New', coverImageId: 'm1', seoTitle: 'New title' }),
      previous,
      { bodyChanged: true },
    );
    expect(result).toEqual({
      ok: true,
      data: {
        body: body('New'),
        related: [{ id: 'x' }],
        coverImage: { id: 'm1', alt: 'Kept alt' },
        seo: { metaTitle: 'New title', noIndex: true },
      },
    });
  });

  it('leaves the stored rich text alone when the body did not change', () => {
    const stored = {
      type: 'doc',
      content: [{ type: 'paragraph', children: [{ text: 'Stored' }] }],
    };
    const result = draftToData(
      draft({ body: 'ignored' }),
      { body: stored },
      { bodyChanged: false },
    );
    expect(result.ok && result.data.body).toBe(stored);
  });

  it('removes cleared optional fields', () => {
    const result = draftToData(
      draft(),
      { body: body('x'), excerpt: 'Old', coverImage: { id: 'm1' }, seo: { metaTitle: 'T' } },
      { bodyChanged: false },
    );
    expect(result.ok && result.data).toEqual({ body: body('x') });
  });

  it('refuses Markdown the rich text model cannot store', () => {
    const result = draftToData(
      draft({ body: '# Title\n\n```\ncode\n```' }),
      {},
      { bodyChanged: true },
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.fieldErrors.body).toMatch(/cannot store/);
  });
});
