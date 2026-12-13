import type {
  ActivityAction,
  ActivitySubject,
  ContentStatus,
  ContentType,
  UserRole,
} from '../../lib/domain';
import type {
  ActivityPage,
  AuthorSummary,
  CollectionDetail,
  CollectionSummary,
  ContentDetail,
  ContentListQuery,
  ContentListResult,
  ContentListRow,
  CurrentUser,
  MediaItem,
  SearchHit,
  TaxonomyTerm,
  UserSummary,
  Workspace,
} from '../../lib/types';

/**
 * The persistence port. Services depend on this interface only; the SQLite adapter implements it
 * today, and a PostgreSQL adapter or one that calls the OrvenCMS REST API could replace it.
 * Every workspace-owned method takes the workspace id first: callers never get cross-workspace
 * data by omission.
 */
export interface CmsRepository {
  workspaces: {
    list: () => Workspace[];
    get: (id: string) => Workspace | null;
    update: (id: string, patch: Partial<Pick<Workspace, 'name' | 'description'>>) => void;
    getSetting: <T>(workspaceId: string, key: string) => T | null;
    setSetting: (workspaceId: string, key: string, value: unknown) => void;
  };

  users: {
    list: () => UserSummary[];
    get: (id: string) => CurrentUser | null;
    emailExists: (email: string) => boolean;
    insert: (user: {
      id: string;
      name: string;
      email: string;
      title: string;
      role: UserRole;
    }) => void;
    updateRole: (id: string, role: UserRole) => void;
  };

  authors: {
    list: (workspaceId: string) => AuthorSummary[];
    exists: (id: string) => boolean;
  };

  content: {
    list: (workspaceId: string, query: ContentListQuery) => ContentListResult;
    get: (workspaceId: string, id: string) => ContentDetail | null;
    getMany: (workspaceId: string, ids: string[]) => ContentListRow[];
    slugTaken: (workspaceId: string, slug: string, excludeId?: string) => boolean;
    insert: (workspaceId: string, entry: ContentWrite & { id: string; createdAt: string }) => void;
    update: (workspaceId: string, id: string, entry: ContentWrite) => void;
    setStatus: (workspaceId: string, ids: string[], patch: StatusPatch) => number;
    delete: (workspaceId: string, ids: string[]) => number;
    dueScheduled: (workspaceId: string, nowIso: string) => ContentListRow[];
    countByStatus: (workspaceId: string) => Record<ContentStatus, number>;
    countByType: (workspaceId: string) => { type: ContentType; count: number }[];
    recentlyEdited: (workspaceId: string, limit: number) => ContentListRow[];
    topByViews: (workspaceId: string, limit: number) => ContentListRow[];
    byStatus: (
      workspaceId: string,
      status: ContentStatus,
      limit: number,
      order: 'asc' | 'desc',
    ) => ContentListRow[];
    publishedSince: (
      workspaceId: string,
      sinceIso: string,
    ) => { publishedAt: string; views: number }[];
    search: (workspaceId: string, q: string, limit: number) => SearchHit[];
  };

  categories: TaxonomyStore;
  tags: TaxonomyStore;

  media: {
    list: (workspaceId: string, filter: { q?: string; kind?: 'image' | 'document' }) => MediaItem[];
    get: (workspaceId: string, id: string) => (MediaItem & { storageKey: string }) | null;
    findByStorageKey: (storageKey: string) => { mimeType: string; workspaceId: string } | null;
    insert: (row: MediaWrite) => void;
    update: (workspaceId: string, id: string, patch: { title: string; alt: string }) => void;
    delete: (workspaceId: string, id: string) => void;
  };

  collections: {
    list: (workspaceId: string) => CollectionSummary[];
    get: (workspaceId: string, id: string) => CollectionDetail | null;
    slugTaken: (workspaceId: string, slug: string, excludeId?: string) => boolean;
    insert: (
      workspaceId: string,
      row: { id: string; name: string; slug: string; description: string; now: string },
    ) => void;
    update: (
      workspaceId: string,
      id: string,
      row: { name: string; slug: string; description: string; now: string },
    ) => void;
    delete: (workspaceId: string, id: string) => void;
    setEntries: (workspaceId: string, id: string, entryIds: string[], now: string) => void;
  };

  activity: {
    record: (entry: ActivityWrite) => void;
    page: (workspaceId: string, filter: ActivityFilter) => ActivityPage;
    recent: (workspaceId: string, limit: number, excludeActorId?: string) => ActivityPage['items'];
    countSince: (workspaceId: string, sinceIso: string, excludeActorId?: string) => number;
  };

  /** Runs the callback atomically. Adapters without transactions may run it directly. */
  transaction: <T>(fn: () => T) => T;
}

export interface TaxonomyStore {
  list: (workspaceId: string) => TaxonomyTerm[];
  get: (workspaceId: string, id: string) => TaxonomyTerm | null;
  slugTaken: (workspaceId: string, slug: string, excludeId?: string) => boolean;
  insert: (
    workspaceId: string,
    row: { id: string; name: string; slug: string; description: string; createdAt: string },
  ) => void;
  update: (
    workspaceId: string,
    id: string,
    row: { name: string; slug: string; description: string },
  ) => void;
  delete: (workspaceId: string, id: string) => void;
}

export interface ContentWrite {
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  type: ContentType;
  status: ContentStatus;
  authorId: string;
  categoryId: string | null;
  featuredMediaId: string | null;
  seoTitle: string;
  seoDescription: string;
  scheduledFor: string | null;
  publishedAt: string | null;
  wordCount: number;
  updatedAt: string;
  tagIds: string[];
}

export interface StatusPatch {
  status: ContentStatus;
  updatedAt: string;
  publishedAt?: string | null;
  scheduledFor?: string | null;
}

export interface MediaWrite {
  id: string;
  workspaceId: string;
  filename: string;
  title: string;
  alt: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  storageKey: string;
  uploadedById: string;
  createdAt: string;
}

export interface ActivityWrite {
  workspaceId: string;
  actorId: string | null;
  action: ActivityAction;
  subjectType: ActivitySubject;
  subjectId: string | null;
  subjectLabel: string;
  detail?: string | null;
  createdAt: string;
}

export interface ActivityFilter {
  cursor?: string | null;
  limit: number;
  actions?: ActivityAction[];
  subjectTypes?: ActivitySubject[];
  actorId?: string;
  q?: string;
}
