import type { ContentListSearch, MediaKind } from './domain';

/**
 * Query key factory. The workspace is resolved on the server from a cookie, so every key sits
 * under `['ws', workspaceId]`; switching workspaces changes every key and nothing is shared
 * between workspaces by accident.
 */
export const qk = {
  all: (ws: string) => ['ws', ws] as const,
  dashboard: (ws: string) => ['ws', ws, 'dashboard'] as const,
  lookups: (ws: string) => ['ws', ws, 'lookups'] as const,
  content: {
    all: (ws: string) => ['ws', ws, 'content'] as const,
    list: (ws: string, search: ContentListSearch) => ['ws', ws, 'content', 'list', search] as const,
    detail: (ws: string, id: string) => ['ws', ws, 'content', 'detail', id] as const,
  },
  media: {
    all: (ws: string) => ['ws', ws, 'media'] as const,
    list: (ws: string, filters: { q?: string; kind?: MediaKind }) =>
      ['ws', ws, 'media', 'list', filters] as const,
  },
  collections: {
    all: (ws: string) => ['ws', ws, 'collections'] as const,
    detail: (ws: string, id: string) => ['ws', ws, 'collections', id] as const,
  },
  terms: (ws: string, kind: 'category' | 'tag') => ['ws', ws, 'terms', kind] as const,
  authors: (ws: string) => ['ws', ws, 'authors'] as const,
  users: () => ['users'] as const,
  activity: (ws: string, filters: object) => ['ws', ws, 'activity', filters] as const,
  notifications: (ws: string) => ['ws', ws, 'notifications'] as const,
  settings: (ws: string) => ['ws', ws, 'settings'] as const,
  search: (ws: string, q: string) => ['ws', ws, 'search', q] as const,
  /**
   * Connected mode. Keys start with the OrvenCMS organization id, so two organizations can never
   * share a cache entry, and switching organizations clears everything anyway.
   */
  orven: {
    all: (org: string) => ['orven', org] as const,
    overview: (org: string) => ['orven', org, 'overview'] as const,
    contentTypes: (org: string) => ['orven', org, 'content-types'] as const,
    entries: (org: string) => ['orven', org, 'content'] as const,
    entryList: (org: string, filters: { contentType: string; status?: string | undefined }) =>
      ['orven', org, 'content', 'list', filters] as const,
    entry: (org: string, id: string) => ['orven', org, 'content', 'detail', id] as const,
    media: (org: string) => ['orven', org, 'media'] as const,
  },
};
