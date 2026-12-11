import { z } from 'zod';

/**
 * Rich text is stored as a small structured document, never as HTML, so
 * content cannot carry executable markup. Frontends render it with their own
 * components. Links are restricted to safe URL schemes.
 *
 *   { "type": "doc", "content": [
 *       { "type": "heading", "level": 2, "children": [{ "text": "Welcome" }] },
 *       { "type": "paragraph", "children": [{ "text": "Fresh pasta ", "marks": ["bold"] }] } ] }
 */
/**
 * http(s), mailto, tel, site-relative paths and anchors. No whitespace,
 * control characters or backslashes anywhere: browsers strip or rewrite them,
 * so `/\\evil.com` or `/<tab>/evil.com` would become `//evil.com` (another host).
 */
export const SAFE_URL_PATTERN = /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\])|#)[^\s\\\p{Cc}]*$/iu;

export const safeUrlSchema = z
  .string()
  .max(2048)
  .regex(SAFE_URL_PATTERN, 'Only http(s), mailto, tel, relative and anchor links are allowed');

const textSchema = z.strictObject({
  text: z.string().max(10_000),
  marks: z
    .array(z.enum(['bold', 'italic', 'underline', 'code']))
    .max(4)
    .optional(),
  link: safeUrlSchema.optional(),
});

const inlineSchema = z.array(textSchema).max(500);

const blockNodeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('paragraph'), children: inlineSchema }),
  z.strictObject({
    type: z.literal('heading'),
    level: z.int().min(2).max(4),
    children: inlineSchema,
  }),
  z.strictObject({ type: z.literal('quote'), children: inlineSchema }),
  z.strictObject({
    type: z.literal('list'),
    ordered: z.boolean(),
    items: z.array(inlineSchema).max(200),
  }),
]);

export const richTextSchema = z.strictObject({
  type: z.literal('doc'),
  content: z.array(blockNodeSchema).max(1000),
});

export type RichTextDocument = z.infer<typeof richTextSchema>;
export type RichTextNode = RichTextDocument['content'][number];

/** Plain text of a document (for excerpts, search and length limits). */
export function richTextToPlainText(document: RichTextDocument): string {
  return document.content
    .map((node) => {
      const inline = (children: { text: string }[]) => children.map((child) => child.text).join('');
      if (node.type === 'list') return node.items.map(inline).join('\n');
      return inline(node.children);
    })
    .join('\n\n');
}

export function isRichTextEmpty(value: unknown): boolean {
  const parsed = richTextSchema.safeParse(value);
  return !parsed.success || richTextToPlainText(parsed.data).trim().length === 0;
}
