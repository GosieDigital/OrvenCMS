import { describe, expect, it } from 'vitest';
import {
  contentListSearchSchema,
  countWords,
  readingMinutes,
  slugify,
  slugSchema,
  workspaceSettingsSchema,
} from './domain';

describe('slugify', () => {
  it('produces lower-case, hyphenated ASCII', () => {
    expect(slugify('  Crème Brûlée: the Basics! ')).toBe('creme-brulee-the-basics');
  });

  it('never ends with a hyphen after truncation', () => {
    const slug = slugify(`${'a'.repeat(119)} b`);
    expect(slug.length).toBeLessThanOrEqual(120);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('creates slugs the slug schema accepts', () => {
    expect(slugSchema.safeParse(slugify('Wine & drinks')).success).toBe(true);
  });
});

describe('countWords and readingMinutes', () => {
  it('ignores Markdown syntax and fenced code', () => {
    expect(countWords('## Title\n\n**Bold** words here\n\n```ts\nconst x = 1;\n```')).toBe(4);
    expect(countWords('')).toBe(0);
  });

  it('rounds reading time and never returns zero', () => {
    expect(readingMinutes(0)).toBe(1);
    expect(readingMinutes(460)).toBe(2);
  });
});

describe('contentListSearchSchema', () => {
  it('accepts a single status or a list of statuses', () => {
    expect(contentListSearchSchema.parse({ status: 'scheduled' }).status).toEqual(['scheduled']);
    expect(contentListSearchSchema.parse({ status: ['draft', 'published'] }).status).toEqual([
      'draft',
      'published',
    ]);
  });

  it('drops invalid values instead of failing the route', () => {
    const parsed = contentListSearchSchema.parse({ status: 'nope', size: 37, page: 0, sort: 'x' });
    expect(parsed).toEqual({
      q: undefined,
      status: undefined,
      type: undefined,
      author: undefined,
      category: undefined,
      tag: undefined,
      from: undefined,
      to: undefined,
      sort: undefined,
      dir: undefined,
      page: undefined,
      size: undefined,
    });
  });
});

describe('workspaceSettingsSchema', () => {
  const base = {
    name: 'Harbour',
    description: '',
    defaultContentType: 'article',
    defaultAuthorId: null,
  } as const;

  it('allows an empty preview URL or a full http(s) URL', () => {
    expect(workspaceSettingsSchema.safeParse({ ...base, previewBaseUrl: '' }).success).toBe(true);
    expect(
      workspaceSettingsSchema.safeParse({ ...base, previewBaseUrl: 'https://example.com' }).success,
    ).toBe(true);
  });

  it('rejects other URLs', () => {
    expect(
      workspaceSettingsSchema.safeParse({ ...base, previewBaseUrl: 'javascript:alert(1)' }).success,
    ).toBe(false);
  });
});
