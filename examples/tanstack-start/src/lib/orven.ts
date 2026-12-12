import { z } from 'zod';
import type {
  AccessDto,
  ContentEntryDto,
  ContentEntrySummaryDto,
  MediaAssetDto,
  OrganizationDto,
  PublicationStatus,
} from '@orven/sdk';

/**
 * Client-safe types and schemas for connected mode. Everything here is either a type re-export
 * of `@orven/sdk` (erased at build time) or plain data, so browser bundles never include the SDK.
 */
export type {
  AccessDto,
  ContentEntryDto,
  ContentEntrySummaryDto,
  MediaAssetDto,
  OrganizationDto,
  PublicationStatus,
};

/** `PUBLICATION_STATUSES` in `@orven/content` (`packages/content/src/publication.ts`). */
export const ORVEN_STATUSES = [
  'draft',
  'published',
  'archived',
] as const satisfies readonly PublicationStatus[];

export const ORVEN_STATUS_LABELS: Record<PublicationStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  archived: 'Archived',
};

/** The content type whose fields this example edits in full (see `docs/SDK-INTEGRATION.md`). */
export const EDITABLE_CONTENT_TYPE = 'blogPost';

/** Same rule as the OrvenCMS content service (`packages/content/src/service/service.ts`). */
export const orvenSlugSchema = z
  .string()
  .trim()
  .min(1, 'A slug is required.')
  .max(120, 'Keep the slug under 120 characters.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and dashes.');

/**
 * The editor's model of a `blogPost`. Limits mirror the content type definition in
 * `packages/content/src/library/core-module.ts`; the server validates again on save.
 */
export const connectedDraftSchema = z.object({
  title: z.string().trim().min(1, 'Give the entry a title.').max(300),
  slug: orvenSlugSchema,
  excerpt: z.string().max(300, 'Keep the excerpt under 300 characters.'),
  /** Markdown in the editor; stored as OrvenCMS rich text. */
  body: z.string().trim().min(1, 'The body is required.').max(200_000),
  coverImageId: z.string().nullable(),
  seoTitle: z.string().max(70, 'Search engines truncate titles after about 70 characters.'),
  seoDescription: z
    .string()
    .max(160, 'Search engines truncate descriptions after about 160 characters.'),
});
export type ConnectedDraft = z.infer<typeof connectedDraftSchema>;

/** Title and slug only: for content types whose fields this example does not edit. */
export const connectedBasicsSchema = connectedDraftSchema.pick({ title: true, slug: true });
export type ConnectedBasics = z.infer<typeof connectedBasicsSchema>;

export const ENTRY_INTENTS = ['save', 'publish'] as const;
export type EntryIntent = (typeof ENTRY_INTENTS)[number];

export interface ConnectedContentType {
  name: string;
  label: string;
  pluralLabel: string;
  kind: 'collection' | 'single';
  /** True when this example's editor knows the type's fields. */
  editable: boolean;
}

/** What the editor needs for one entry. */
export interface ConnectedEntry {
  entry: ContentEntryDto;
  /** Present for the editable content type. */
  draft: ConnectedDraft | null;
  /**
   * Formatting in the stored body that Markdown cannot express (e.g. underline). The body is
   * then read-only here, and saving leaves it untouched.
   */
  bodyLossy: string[];
  /** Data fields this editor does not show; they are sent back unchanged on save. */
  preservedFields: string[];
}

export interface ConnectedOverview {
  organization: OrganizationDto;
  access: AccessDto;
  apiHost: string;
  contentTypes: (ConnectedContentType & { count: number; more: boolean })[];
  media: { count: number; more: boolean };
}

/** A media asset as the UI gets it: `url` is the public OrvenCMS URL. */
export interface ConnectedMediaAsset extends MediaAssetDto {
  /** Same-origin thumbnail URL for images (see `src/routes/orven-media/$.ts`); null otherwise. */
  previewUrl: string | null;
}

export const MEDIA_UPLOAD_LIMITS = {
  /** `MEDIA_LIMITS` in `packages/content/src/service/service.ts`. */
  maxBytes: 10 * 1024 * 1024,
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'application/pdf',
  ],
} as const;

export function can(access: Pick<AccessDto, 'permissions'> | undefined, permission: string) {
  return access?.permissions.includes(permission) ?? false;
}
