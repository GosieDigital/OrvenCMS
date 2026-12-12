import type {
  ActivityAction,
  ActivitySubject,
  ContentSortColumn,
  ContentStatus,
  ContentType,
  MediaKind,
  UserRole,
} from './domain';

/** Read models returned by server functions. Plain JSON-friendly data; no ORM types leak out. */

export interface Workspace {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  title: string;
  role: UserRole;
}

export interface ShellData {
  /** Chosen by trusted server configuration (ORVEN_SHOWCASE_MODE), never by the client. */
  mode: 'demo' | 'connected';
  /** In connected mode: an OrvenCMS organization, shown as a workspace. */
  workspace: Workspace;
  workspaces: Workspace[];
  user: CurrentUser;
  sidebarOpen: boolean;
  /** Connected mode only: what the OrvenCMS server reports for the configured token. */
  connection: {
    apiHost: string;
    locale: string;
    roles: string[];
    permissions: string[];
  } | null;
}

export interface ContentListQuery {
  q?: string;
  statuses?: ContentStatus[];
  types?: ContentType[];
  authorId?: string;
  categoryId?: string;
  tagId?: string;
  updatedFrom?: string;
  updatedTo?: string;
  sort: ContentSortColumn;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export interface ContentListRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  status: ContentStatus;
  type: ContentType;
  authorId: string;
  authorName: string;
  categoryId: string | null;
  categoryName: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  scheduledFor: string | null;
  views: number;
  wordCount: number;
}

export interface ContentListResult {
  rows: ContentListRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface MediaItem {
  id: string;
  filename: string;
  title: string;
  alt: string;
  mimeType: string;
  kind: MediaKind;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  url: string;
  createdAt: string;
  uploadedByName: string | null;
  usageCount: number;
}

export interface ContentDetail extends ContentListRow {
  body: string;
  seoTitle: string;
  seoDescription: string;
  featuredMediaId: string | null;
  featuredMedia: MediaItem | null;
  tagIds: string[];
  tags: { id: string; name: string; slug: string }[];
  authorBio: string;
  collections: { id: string; name: string }[];
}

export interface TaxonomyTerm {
  id: string;
  name: string;
  slug: string;
  description: string;
  entryCount: number;
  publishedCount: number;
  createdAt: string;
}

export interface AuthorSummary {
  id: string;
  name: string;
  slug: string;
  email: string;
  bio: string;
  userId: string | null;
  entryCount: number;
  publishedCount: number;
  draftCount: number;
  totalViews: number;
  lastPublishedAt: string | null;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  title: string;
  role: UserRole;
  status: 'active' | 'invited';
  lastActiveAt: string | null;
  createdAt: string;
  authorId: string | null;
}

export interface CollectionSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  entryCount: number;
  publishedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionEntry {
  id: string;
  title: string;
  status: ContentStatus;
  type: ContentType;
  updatedAt: string;
  position: number;
}

export interface CollectionDetail extends CollectionSummary {
  entries: CollectionEntry[];
}

export interface ActivityItem {
  id: string;
  action: ActivityAction;
  subjectType: ActivitySubject;
  subjectId: string | null;
  subjectLabel: string;
  detail: string | null;
  createdAt: string;
  actor: { id: string; name: string } | null;
}

export interface ActivityPage {
  items: ActivityItem[];
  nextCursor: string | null;
  total: number;
}

export interface NotificationsData {
  items: ActivityItem[];
  unreadCount: number;
  readAt: string | null;
}

export interface DashboardData {
  totals: Record<ContentStatus, number> & { all: number };
  recentlyEdited: ContentListRow[];
  recentActivity: ActivityItem[];
  topByViews: ContentListRow[];
  upcoming: ContentListRow[];
  inReview: ContentListRow[];
  publishedByWeek: { weekStart: string; count: number }[];
  viewsLast90: number;
  typeBreakdown: { type: ContentType; count: number }[];
}

export interface SearchHit {
  kind: 'content' | 'media' | 'collection' | 'author';
  id: string;
  title: string;
  subtitle: string;
  status?: ContentStatus;
}

export interface LookupData {
  authors: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  tags: { id: string; name: string }[];
}
