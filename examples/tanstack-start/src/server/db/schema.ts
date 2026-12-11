import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_SUBJECTS,
  CONTENT_STATUSES,
  CONTENT_TYPES,
  USER_ROLES,
} from '../../lib/domain';

/**
 * SQLite schema. Timestamps are ISO-8601 UTC strings, which sort lexicographically.
 * Every workspace-owned table carries workspace_id; services always filter by it.
 */

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdAt: text('created_at').notNull().default(now),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  title: text('title').notNull().default(''),
  role: text('role', { enum: USER_ROLES }).notNull(),
  status: text('status', { enum: ['active', 'invited'] })
    .notNull()
    .default('active'),
  lastActiveAt: text('last_active_at'),
  createdAt: text('created_at').notNull().default(now),
});

export const authors = sqliteTable('authors', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  email: text('email').notNull().default(''),
  bio: text('bio').notNull().default(''),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(now),
});

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('categories_workspace_slug').on(t.workspaceId, t.slug)],
);

export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('tags_workspace_slug').on(t.workspaceId, t.slug)],
);

export const media = sqliteTable(
  'media',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    title: text('title').notNull(),
    alt: text('alt').notNull().default(''),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    width: integer('width'),
    height: integer('height'),
    storageKey: text('storage_key').notNull().unique(),
    uploadedById: text('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('media_workspace_created').on(t.workspaceId, t.createdAt)],
);

export const contentEntries = sqliteTable(
  'content_entries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    type: text('type', { enum: CONTENT_TYPES }).notNull(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    excerpt: text('excerpt').notNull().default(''),
    body: text('body').notNull().default(''),
    status: text('status', { enum: CONTENT_STATUSES }).notNull().default('draft'),
    authorId: text('author_id')
      .notNull()
      .references(() => authors.id),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    featuredMediaId: text('featured_media_id').references(() => media.id, {
      onDelete: 'set null',
    }),
    seoTitle: text('seo_title').notNull().default(''),
    seoDescription: text('seo_description').notNull().default(''),
    scheduledFor: text('scheduled_for'),
    publishedAt: text('published_at'),
    wordCount: integer('word_count').notNull().default(0),
    views: integer('views').notNull().default(0),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [
    uniqueIndex('content_workspace_slug').on(t.workspaceId, t.slug),
    index('content_workspace_status').on(t.workspaceId, t.status),
    index('content_workspace_updated').on(t.workspaceId, t.updatedAt),
    index('content_workspace_scheduled').on(t.workspaceId, t.scheduledFor),
  ],
);

export const contentTags = sqliteTable(
  'content_tags',
  {
    entryId: text('entry_id')
      .notNull()
      .references(() => contentEntries.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.tagId] }), index('content_tags_tag').on(t.tagId)],
);

export const collections = sqliteTable(
  'collections',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [uniqueIndex('collections_workspace_slug').on(t.workspaceId, t.slug)],
);

export const collectionEntries = sqliteTable(
  'collection_entries',
  {
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    entryId: text('entry_id')
      .notNull()
      .references(() => contentEntries.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.entryId] }),
    index('collection_entries_entry').on(t.entryId),
  ],
);

export const activity = sqliteTable(
  'activity',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action', { enum: ACTIVITY_ACTIONS }).notNull(),
    subjectType: text('subject_type', { enum: ACTIVITY_SUBJECTS }).notNull(),
    subjectId: text('subject_id'),
    subjectLabel: text('subject_label').notNull(),
    detail: text('detail'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('activity_workspace_created').on(t.workspaceId, t.createdAt)],
);

export const settings = sqliteTable(
  'settings',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type AuthorRow = typeof authors.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type MediaRow = typeof media.$inferSelect;
export type ContentEntryRow = typeof contentEntries.$inferSelect;
export type CollectionRow = typeof collections.$inferSelect;
export type ActivityRow = typeof activity.$inferSelect;
