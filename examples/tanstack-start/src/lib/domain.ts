import { z } from 'zod';

/**
 * Client-safe domain vocabulary shared by the server (validation, persistence) and the UI
 * (labels, filters, forms). Server-only code lives under src/server.
 */

export const CONTENT_STATUSES = [
  'draft',
  'in_review',
  'scheduled',
  'published',
  'archived',
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  scheduled: 'Scheduled',
  published: 'Published',
  archived: 'Archived',
};

export const CONTENT_TYPES = ['article', 'guide', 'news', 'recipe', 'page'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export const CONTENT_TYPE_LABELS: Record<ContentType, string> = {
  article: 'Article',
  guide: 'Guide',
  news: 'News',
  recipe: 'Recipe',
  page: 'Page',
};

export const USER_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
};

export const ACTIVITY_ACTIONS = [
  'created',
  'updated',
  'published',
  'unpublished',
  'scheduled',
  'submitted',
  'archived',
  'deleted',
  'uploaded',
  'invited',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const ACTIVITY_SUBJECTS = [
  'content',
  'media',
  'collection',
  'category',
  'tag',
  'user',
  'workspace',
] as const;
export type ActivitySubject = (typeof ACTIVITY_SUBJECTS)[number];

export const SORTABLE_CONTENT_COLUMNS = [
  'title',
  'status',
  'type',
  'author',
  'category',
  'updatedAt',
  'createdAt',
] as const;
export type ContentSortColumn = (typeof SORTABLE_CONTENT_COLUMNS)[number];

export const PAGE_SIZES = [25, 50, 100, 250] as const;

export const slugSchema = z
  .string()
  .trim()
  .min(1, 'A slug is required.')
  .max(120, 'Keep the slug under 120 characters.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens.');

const isoDateTime = z.iso.datetime({ offset: true });

/** Accepts `?status=draft` (hand-written links) as well as the router's `?status=["draft"]`. */
export const oneOrMany = <T extends z.ZodType>(item: T) =>
  z.union([item.transform((v) => [v]), z.array(item)]);

/** Query string of the content list. Lives in the URL so every view is a deep link. */
export const contentListSearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  status: oneOrMany(z.enum(CONTENT_STATUSES)).optional().catch(undefined),
  type: oneOrMany(z.enum(CONTENT_TYPES)).optional().catch(undefined),
  author: z.string().optional().catch(undefined),
  category: z.string().optional().catch(undefined),
  tag: z.string().optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  sort: z.enum(SORTABLE_CONTENT_COLUMNS).optional().catch(undefined),
  dir: z.enum(['asc', 'desc']).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
  size: z
    .number()
    .int()
    .refine((n) => (PAGE_SIZES as readonly number[]).includes(n))
    .optional()
    .catch(undefined),
});
export type ContentListSearch = z.infer<typeof contentListSearchSchema>;

export const DEFAULT_CONTENT_SORT: { sort: ContentSortColumn; dir: 'asc' | 'desc' } = {
  sort: 'updatedAt',
  dir: 'desc',
};
export const DEFAULT_PAGE_SIZE = 50;

/** The editable fields of an entry. The editor form and the save server function share it. */
export const contentDraftSchema = z
  .object({
    title: z.string().trim().min(3, 'Give the entry a title of at least 3 characters.').max(160),
    slug: slugSchema,
    excerpt: z.string().trim().max(320, 'Keep the excerpt under 320 characters.'),
    body: z.string().max(200_000),
    type: z.enum(CONTENT_TYPES),
    authorId: z.string().min(1, 'Choose an author.'),
    categoryId: z.string().nullable(),
    tagIds: z.array(z.string()).max(12, 'Use at most 12 tags.'),
    featuredMediaId: z.string().nullable(),
    seoTitle: z
      .string()
      .trim()
      .max(70, 'Search engines truncate titles after about 70 characters.'),
    seoDescription: z
      .string()
      .trim()
      .max(160, 'Search engines truncate descriptions after about 160 characters.'),
  })
  .strict();
export type ContentDraft = z.infer<typeof contentDraftSchema>;

export const CONTENT_INTENTS = ['save', 'publish', 'unpublish', 'schedule', 'submit'] as const;
export type ContentIntent = (typeof CONTENT_INTENTS)[number];

export const saveContentInputSchema = z
  .object({
    id: z.string().optional(),
    draft: contentDraftSchema,
    intent: z.enum(CONTENT_INTENTS),
    scheduledFor: isoDateTime.nullable().optional(),
    expectedUpdatedAt: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.intent === 'schedule') {
      if (!value.scheduledFor) {
        ctx.addIssue({ code: 'custom', path: ['scheduledFor'], message: 'Pick a date and time.' });
      } else if (Date.parse(value.scheduledFor) <= Date.now()) {
        ctx.addIssue({
          code: 'custom',
          path: ['scheduledFor'],
          message: 'Schedule a time in the future.',
        });
      }
    }
    if (value.intent === 'publish' && value.draft.body.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['draft', 'body'],
        message: 'An entry needs body content before it is published.',
      });
    }
  });
export type SaveContentInput = z.infer<typeof saveContentInputSchema>;

export const BULK_ACTIONS = ['publish', 'unpublish', 'archive', 'delete'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export const bulkContentInputSchema = z.object({
  ids: z.array(z.string()).min(1).max(1000),
  action: z.enum(BULK_ACTIONS),
});

export const taxonomyInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(60),
  slug: slugSchema,
  description: z.string().trim().max(240).default(''),
});
export type TaxonomyInput = z.infer<typeof taxonomyInputSchema>;

export const collectionInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(80),
  slug: slugSchema,
  description: z.string().trim().max(500, 'Keep the description under 500 characters.'),
});
export type CollectionInput = z.infer<typeof collectionInputSchema>;

export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(60),
  description: z.string().trim().max(240),
  defaultContentType: z.enum(CONTENT_TYPES),
  defaultAuthorId: z.string().nullable(),
  previewBaseUrl: z
    .string()
    .trim()
    .max(200)
    .refine(
      (v) => v === '' || /^https?:\/\/[^\s]+$/.test(v),
      'Use a full http(s) URL or leave it empty.',
    ),
});
export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>;

export const ACCEPTED_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
] as const;
export type MediaMimeType = (typeof ACCEPTED_MEDIA_TYPES)[number];
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export const MEDIA_KINDS = ['image', 'document'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export function mediaKind(mimeType: string): MediaKind {
  return mimeType.startsWith('image/') ? 'image' : 'document';
}

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '');
}

export function countWords(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`[\]()|-]/g, ' ')
    .trim();
  return text ? text.split(/\s+/).length : 0;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 230));
}
