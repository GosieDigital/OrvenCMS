import type { RichTextDocument } from '@orven/sdk';

/**
 * Markdown ⇄ OrvenCMS rich text.
 *
 * OrvenCMS stores rich text as a structured document, never as HTML or Markdown
 * (`packages/content/src/engine/rich-text.ts`). Its schema has paragraphs, headings (levels
 * 2–4), quotes and flat lists, with bold, italic, underline and code marks and links on safe
 * URLs. The editor in this example writes Markdown, so connected mode converts in both
 * directions. Only what the schema can hold is converted. Anything else is reported, so the
 * editor can refuse to save instead of silently dropping it.
 */

type Block = RichTextDocument['content'][number];
type TextNode = Extract<Block, { type: 'paragraph' }>['children'][number];
type Mark = NonNullable<TextNode['marks']>[number];

/** Copied from `SAFE_URL_PATTERN` in `@orven/content` (not a dependency of this example). */
const SAFE_URL = /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\])|#)[^\s\\\p{Cc}]*$/iu;

export function isSafeRichTextUrl(url: string): boolean {
  return url.length <= 2048 && SAFE_URL.test(url);
}

export interface MarkdownToRichTextResult {
  document: RichTextDocument;
  /** Human-readable names of Markdown features that OrvenCMS rich text cannot store. */
  unsupported: string[];
}

export function markdownToRichText(markdown: string): MarkdownToRichTextResult {
  const unsupported = new Set<string>();
  const content: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let quote: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const inline = (text: string) => parseInline(text.trim(), unsupported);
  const flush = () => {
    if (paragraph.length > 0) {
      content.push({ type: 'paragraph', children: inline(paragraph.join(' ')) });
      paragraph = [];
    }
    if (quote.length > 0) {
      content.push({ type: 'quote', children: inline(quote.join(' ')) });
      quote = [];
    }
    if (list) {
      content.push({ type: 'list', ordered: list.ordered, items: list.items.map(inline) });
      list = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flush();
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      unsupported.add('Code blocks');
      flush();
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      unsupported.add('Horizontal rules');
      flush();
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      unsupported.add('Tables');
      continue;
    }
    if (/^\s*<[a-zA-Z/!]/.test(line)) {
      unsupported.add('HTML');
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]?.length ?? 0;
      if (level === 1) unsupported.add('Level 1 headings (the title is the page heading)');
      else if (level > 4) unsupported.add('Headings below level 4');
      else {
        content.push({
          type: 'heading',
          level,
          children: inline(heading[2] ?? ''),
        });
      }
      continue;
    }
    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) {
      if (paragraph.length > 0 || list) flush();
      quote.push(quoted[1] ?? '');
      continue;
    }
    const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (item) {
      if ((item[1] ?? '').length >= 2) {
        unsupported.add('Nested lists');
        continue;
      }
      const ordered = /\d/.test(item[2] ?? '');
      if (paragraph.length > 0 || quote.length > 0 || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[3] ?? '');
      continue;
    }
    if (list && /^\s{2,}\S/.test(raw)) {
      // A continuation line of the previous list item.
      const last = list.items.length - 1;
      list.items[last] = `${list.items[last] ?? ''} ${line.trim()}`;
      continue;
    }
    if (quote.length > 0 || list) flush();
    paragraph.push(line);
  }
  flush();
  return { document: { type: 'doc', content }, unsupported: [...unsupported] };
}

function parseInline(source: string, unsupported: Set<string>): TextNode[] {
  const out: TextNode[] = [];
  walk(source, [], undefined, out, unsupported);
  return mergeAdjacent(out);
}

function walk(
  src: string,
  marks: Mark[],
  link: string | undefined,
  out: TextNode[],
  unsupported: Set<string>,
): void {
  let buffer = '';
  const push = (text: string, nodeMarks: Mark[]) => {
    if (text === '') return;
    const node: TextNode = { text };
    if (nodeMarks.length > 0) node.marks = [...new Set(nodeMarks)];
    if (link !== undefined) node.link = link;
    out.push(node);
  };
  const flush = () => {
    push(buffer, marks);
    buffer = '';
  };

  let i = 0;
  while (i < src.length) {
    const char = src[i] ?? '';
    if (char === '\\' && i + 1 < src.length) {
      buffer += src[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (char === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        push(src.slice(i + 1, end), [...marks, 'code']);
        i = end + 1;
        continue;
      }
    }
    const double = src.slice(i, i + 2);
    if (double === '**' || double === '__') {
      const end = src.indexOf(double, i + 2);
      if (end > i + 2) {
        flush();
        walk(src.slice(i + 2, end), [...marks, 'bold'], link, out, unsupported);
        i = end + 2;
        continue;
      }
    }
    const before = i === 0 ? ' ' : (src[i - 1] ?? ' ');
    if ((char === '*' || (char === '_' && !/[\p{L}\p{N}]/u.test(before))) && src[i + 1] !== ' ') {
      const end = src.indexOf(char, i + 1);
      if (end > i + 1) {
        flush();
        walk(src.slice(i + 1, end), [...marks, 'italic'], link, out, unsupported);
        i = end + 1;
        continue;
      }
    }
    if (char === '!' && src[i + 1] === '[') {
      const image = /^!\[[^\]]*\]\([^)]*\)/.exec(src.slice(i));
      if (image) {
        unsupported.add('Images (use the cover image field)');
        i += image[0].length;
        continue;
      }
    }
    if (char === '[' && link === undefined) {
      const match = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(src.slice(i));
      if (match) {
        const url = match[2] ?? '';
        flush();
        if (isSafeRichTextUrl(url)) {
          walk(match[1] ?? '', marks, url, out, unsupported);
        } else {
          unsupported.add('Links other than http(s), mailto, tel, relative or #anchor');
          walk(match[1] ?? '', marks, undefined, out, unsupported);
        }
        i += match[0].length;
        continue;
      }
    }
    buffer += char;
    i += 1;
  }
  flush();
}

function sameFormat(a: TextNode, b: TextNode): boolean {
  const marksA = [...(a.marks ?? [])].sort().join();
  const marksB = [...(b.marks ?? [])].sort().join();
  return marksA === marksB && a.link === b.link;
}

function mergeAdjacent(nodes: TextNode[]): TextNode[] {
  const merged: TextNode[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (last && sameFormat(last, node)) last.text += node.text;
    else merged.push({ ...node });
  }
  return merged;
}

export interface RichTextToMarkdownResult {
  markdown: string;
  /** Formatting present in the document that Markdown here cannot express (e.g. underline). */
  lossy: string[];
}

export function richTextToMarkdown(document: RichTextDocument): RichTextToMarkdownResult {
  const lossy = new Set<string>();
  const blocks = document.content.map((block) => {
    switch (block.type) {
      case 'paragraph':
        return escapeBlockStart(inlineToMarkdown(block.children, lossy));
      case 'heading':
        return `${'#'.repeat(block.level)} ${inlineToMarkdown(block.children, lossy)}`;
      case 'quote':
        return `> ${inlineToMarkdown(block.children, lossy)}`;
      case 'list':
        return block.items
          .map(
            (item, index) =>
              `${block.ordered ? `${String(index + 1)}.` : '-'} ${inlineToMarkdown(item, lossy)}`,
          )
          .join('\n');
    }
  });
  return { markdown: blocks.join('\n\n'), lossy: [...lossy] };
}

function escapeText(text: string): string {
  return text.replace(/([\\`*_[\]])/g, '\\$1');
}

/** A paragraph must not start with something that reads as block syntax. */
function escapeBlockStart(markdown: string): string {
  return /^(#{1,6}\s|>|[-*+]\s|\d{1,9}[.)]\s)/.test(markdown) ? `\\${markdown}` : markdown;
}

function inlineToMarkdown(nodes: readonly TextNode[], lossy: Set<string>): string {
  return nodes
    .map((node) => {
      const marks = new Set(node.marks ?? []);
      if (marks.has('underline')) lossy.add('Underline');
      let text = marks.has('code') ? `\`${node.text.replace(/`/g, '')}\`` : escapeText(node.text);
      if (marks.has('italic')) text = marks.has('bold') ? `_${text}_` : `*${text}*`;
      if (marks.has('bold')) text = `**${text}**`;
      if (node.link !== undefined) text = `[${text}](${node.link})`;
      return text;
    })
    .join('');
}

/** True when a document survives Markdown editing unchanged (no lossy formatting). */
export function roundTripsThroughMarkdown(document: RichTextDocument): boolean {
  const { markdown, lossy } = richTextToMarkdown(document);
  if (lossy.length > 0) return false;
  const back = markdownToRichText(markdown);
  return (
    back.unsupported.length === 0 && JSON.stringify(back.document) === JSON.stringify(document)
  );
}
