import type { ContentEntryDto, JsonObject, RichTextDocument } from '@orven/sdk';
import type { ConnectedDraft, ConnectedEntry } from '../../lib/orven';
import { markdownToRichText, richTextToMarkdown } from '../../lib/rich-text';

/**
 * Maps a `blogPost` entry (`packages/content/src/library/core-module.ts`) to the editor model
 * and back. Field names are the content type's own:
 *   excerpt (textarea) · coverImage (media: { id, alt? }) · body (richText, required)
 *   related (relationship, not edited here) · seo (component: metaTitle, metaDescription,
 *   ogImage, canonicalUrl, noIndex; only the first two are edited here)
 *
 * Saving always sends the entry's full `data` with only the edited fields replaced, so fields
 * this editor does not show (related posts, social image, canonical URL, ...) survive.
 */
const EDITED_FIELDS = ['excerpt', 'coverImage', 'body', 'seo'] as const;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function isRichText(value: unknown): value is RichTextDocument {
  return isObject(value) && value.type === 'doc' && Array.isArray(value.content);
}

export function entryToConnected(entry: ContentEntryDto, editable: boolean): ConnectedEntry {
  const data = entry.data;
  if (!editable) {
    return { entry, draft: null, bodyLossy: [], preservedFields: Object.keys(data) };
  }
  const body = isRichText(data.body) ? richTextToMarkdown(data.body) : { markdown: '', lossy: [] };
  const seo = isObject(data.seo) ? data.seo : {};
  const cover = isObject(data.coverImage) ? data.coverImage : null;
  const preserved = Object.keys(data).filter(
    (key) => !(EDITED_FIELDS as readonly string[]).includes(key),
  );
  for (const key of Object.keys(seo)) {
    if (key !== 'metaTitle' && key !== 'metaDescription') preserved.push(`seo.${key}`);
  }
  return {
    entry,
    draft: {
      title: entry.title,
      slug: entry.slug ?? '',
      excerpt: str(data.excerpt),
      body: body.markdown,
      coverImageId: cover && typeof cover.id === 'string' ? cover.id : null,
      seoTitle: str(seo.metaTitle),
      seoDescription: str(seo.metaDescription),
    },
    bodyLossy: body.lossy,
    preservedFields: preserved,
  };
}

export type DraftToDataResult =
  { ok: true; data: JsonObject } | { ok: false; fieldErrors: Record<string, string> };

/**
 * Builds the `data` to save. `previous` is the stored draft data (empty for new entries).
 * `bodyChanged: false` leaves the stored rich text untouched (used when it cannot round-trip).
 */
export function draftToData(
  draft: ConnectedDraft,
  previous: JsonObject,
  { bodyChanged }: { bodyChanged: boolean },
): DraftToDataResult {
  const data: JsonObject = { ...previous };

  if (bodyChanged || !isRichText(previous.body)) {
    const converted = markdownToRichText(draft.body);
    if (converted.unsupported.length > 0) {
      return {
        ok: false,
        fieldErrors: {
          body: `OrvenCMS rich text cannot store: ${converted.unsupported.join(', ')}.`,
        },
      };
    }
    data.body = converted.document;
  }

  setOptionalText(data, 'excerpt', draft.excerpt);

  const previousCover = isObject(previous.coverImage) ? previous.coverImage : null;
  if (draft.coverImageId === null) delete data.coverImage;
  else if (previousCover?.id !== draft.coverImageId) data.coverImage = { id: draft.coverImageId };

  const seo: JsonObject = isObject(previous.seo) ? { ...previous.seo } : {};
  setOptionalText(seo, 'metaTitle', draft.seoTitle);
  setOptionalText(seo, 'metaDescription', draft.seoDescription);
  if (Object.keys(seo).length > 0) data.seo = seo;
  else delete data.seo;

  return { ok: true, data };
}

/** Empty strings are removed rather than stored, matching how optional text fields read back. */
function setOptionalText(target: JsonObject, key: string, value: string): void {
  const trimmed = value.trim();
  if (trimmed === '') delete target[key];
  else target[key] = trimmed;
}

/** Translates an API issue path to an editor field name. */
export function draftFieldName(path: readonly (string | number)[]): string | undefined {
  const [first, second, third] = path;
  if (first === 'title' || first === 'slug') return first;
  const field = first === 'data' ? second : first;
  const nested = first === 'data' ? third : second;
  switch (field) {
    case 'body':
    case 'excerpt':
      return field;
    case 'coverImage':
      return 'coverImageId';
    case 'seo':
      return nested === 'metaTitle'
        ? 'seoTitle'
        : nested === 'metaDescription'
          ? 'seoDescription'
          : undefined;
    default:
      return undefined;
  }
}
