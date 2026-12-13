import { describe, expect, it } from 'vitest';
import type { RichTextDocument } from '@orven/sdk';
import {
  isSafeRichTextUrl,
  markdownToRichText,
  richTextToMarkdown,
  roundTripsThroughMarkdown,
} from './rich-text';

describe('markdownToRichText', () => {
  it('converts headings, paragraphs, quotes and lists', () => {
    const { document, unsupported } = markdownToRichText(
      '## Welcome\n\nFresh pasta\nevery day.\n\n> Best in town\n\n- one\n- two\n\n1. first\n2. second',
    );
    expect(unsupported).toEqual([]);
    expect(document).toEqual({
      type: 'doc',
      content: [
        { type: 'heading', level: 2, children: [{ text: 'Welcome' }] },
        { type: 'paragraph', children: [{ text: 'Fresh pasta every day.' }] },
        { type: 'quote', children: [{ text: 'Best in town' }] },
        { type: 'list', ordered: false, items: [[{ text: 'one' }], [{ text: 'two' }]] },
        { type: 'list', ordered: true, items: [[{ text: 'first' }], [{ text: 'second' }]] },
      ],
    });
  });

  it('converts inline marks and safe links', () => {
    const { document } = markdownToRichText(
      'A **bold** and *italic* `code` [site](https://example.com) **_both_**',
    );
    expect(document.content[0]).toEqual({
      type: 'paragraph',
      children: [
        { text: 'A ' },
        { text: 'bold', marks: ['bold'] },
        { text: ' and ' },
        { text: 'italic', marks: ['italic'] },
        { text: ' ' },
        { text: 'code', marks: ['code'] },
        { text: ' ' },
        { text: 'site', link: 'https://example.com' },
        { text: ' ' },
        { text: 'both', marks: ['bold', 'italic'] },
      ],
    });
  });

  it('keeps underscores inside words as text', () => {
    const { document } = markdownToRichText('snake_case_name');
    expect(document.content[0]).toEqual({
      type: 'paragraph',
      children: [{ text: 'snake_case_name' }],
    });
  });

  it('reports what rich text cannot store instead of dropping it silently', () => {
    const { unsupported } = markdownToRichText(
      '# Title\n\n```ts\ncode\n```\n\n![alt](/x.png)\n\n| a | b |\n\n---\n\n- a\n  - nested\n\n<div>x</div>\n\n[x](javascript:alert(1))',
    );
    expect(unsupported).toEqual(
      expect.arrayContaining([
        'Level 1 headings (the title is the page heading)',
        'Code blocks',
        'Images (use the cover image field)',
        'Tables',
        'Horizontal rules',
        'Nested lists',
        'HTML',
        'Links other than http(s), mailto, tel, relative or #anchor',
      ]),
    );
  });
});

describe('richTextToMarkdown', () => {
  const doc: RichTextDocument = {
    type: 'doc',
    content: [
      { type: 'heading', level: 3, children: [{ text: 'Menu' }] },
      {
        type: 'paragraph',
        children: [
          { text: '# not a heading, 2*3 ' },
          { text: 'link', marks: ['bold'], link: '/menu' },
        ],
      },
      { type: 'list', ordered: true, items: [[{ text: 'a' }], [{ text: 'b' }]] },
    ],
  };

  it('writes Markdown that converts back to the same document', () => {
    const { markdown, lossy } = richTextToMarkdown(doc);
    expect(lossy).toEqual([]);
    expect(markdown).toBe('### Menu\n\n\\# not a heading, 2\\*3 [**link**](/menu)\n\n1. a\n2. b');
    expect(markdownToRichText(markdown).document).toEqual(doc);
    expect(roundTripsThroughMarkdown(doc)).toBe(true);
  });

  it('flags underline, which Markdown cannot express', () => {
    const underlined: RichTextDocument = {
      type: 'doc',
      content: [{ type: 'paragraph', children: [{ text: 'u', marks: ['underline'] }] }],
    };
    expect(richTextToMarkdown(underlined).lossy).toEqual(['Underline']);
    expect(roundTripsThroughMarkdown(underlined)).toBe(false);
  });
});

describe('isSafeRichTextUrl', () => {
  it('matches the OrvenCMS safe URL rule', () => {
    for (const url of ['https://a.b', 'mailto:x@y.z', 'tel:+49', '/path', '#top']) {
      expect(isSafeRichTextUrl(url)).toBe(true);
    }
    for (const url of ['javascript:alert(1)', '//evil.com', '/\\evil.com', 'data:text/html,x']) {
      expect(isSafeRichTextUrl(url)).toBe(false);
    }
  });
});
