import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { getLookups, getShell } from '@/server/functions/shell.functions';
import { getContentFn, listContentFn } from '@/server/functions/content.functions';
import { listMediaFn } from '@/server/functions/media.functions';
import {
  activityPageFn,
  getCollectionFn,
  getDashboardFn,
  getNotificationsFn,
  getSettingsFn,
  listAuthorsFn,
  listCollectionsFn,
  listTermsFn,
  listUsersFn,
  searchFn,
} from '@/server/functions/workspace.functions';
import type { ActivityAction, ActivitySubject, ContentListSearch, MediaKind } from './domain';
import { qk } from './query-keys';

/**
 * Query definitions shared by route loaders (prefetch on the server and on hover) and
 * components (read from the cache). Server functions are RPC calls from the browser and direct
 * calls during SSR.
 */
export const shellQuery = queryOptions({
  queryKey: ['shell'],
  queryFn: () => getShell(),
  staleTime: 5 * 60_000,
});

export const lookupsQuery = (ws: string) =>
  queryOptions({ queryKey: qk.lookups(ws), queryFn: () => getLookups(), staleTime: 60_000 });

export const dashboardQuery = (ws: string) =>
  queryOptions({ queryKey: qk.dashboard(ws), queryFn: () => getDashboardFn() });

export const contentListQuery = (ws: string, search: ContentListSearch) =>
  queryOptions({
    queryKey: qk.content.list(ws, search),
    queryFn: () => listContentFn({ data: search }),
  });

export const contentDetailQuery = (ws: string, id: string) =>
  queryOptions({
    queryKey: qk.content.detail(ws, id),
    queryFn: () => getContentFn({ data: { id } }),
    // The editor owns its own copy once loaded; don't refetch under a reader's cursor.
    staleTime: Infinity,
  });

export const mediaListQuery = (ws: string, filters: { q?: string; kind?: MediaKind }) =>
  queryOptions({
    queryKey: qk.media.list(ws, filters),
    queryFn: () => listMediaFn({ data: filters }),
  });

export const collectionsQuery = (ws: string) =>
  queryOptions({ queryKey: qk.collections.all(ws), queryFn: () => listCollectionsFn() });

export const collectionQuery = (ws: string, id: string) =>
  queryOptions({
    queryKey: qk.collections.detail(ws, id),
    queryFn: () => getCollectionFn({ data: { id } }),
  });

export const termsQuery = (ws: string, kind: 'category' | 'tag') =>
  queryOptions({ queryKey: qk.terms(ws, kind), queryFn: () => listTermsFn({ data: { kind } }) });

export const authorsQuery = (ws: string) =>
  queryOptions({ queryKey: qk.authors(ws), queryFn: () => listAuthorsFn() });

export const usersQuery = () =>
  queryOptions({ queryKey: qk.users(), queryFn: () => listUsersFn() });

export const notificationsQuery = (ws: string) =>
  queryOptions({ queryKey: qk.notifications(ws), queryFn: () => getNotificationsFn() });

export const settingsQuery = (ws: string) =>
  queryOptions({ queryKey: qk.settings(ws), queryFn: () => getSettingsFn() });

export const searchQuery = (ws: string, q: string) =>
  queryOptions({
    queryKey: qk.search(ws, q),
    queryFn: () => searchFn({ data: { q } }),
    enabled: q.trim().length >= 2,
    staleTime: 15_000,
  });

export interface ActivityFilters {
  actions?: ActivityAction[];
  subjectTypes?: ActivitySubject[];
  q?: string;
}

export const activityQuery = (ws: string, filters: ActivityFilters) =>
  infiniteQueryOptions({
    queryKey: qk.activity(ws, filters),
    queryFn: ({ pageParam }) =>
      activityPageFn({ data: { ...filters, cursor: pageParam, limit: 100 } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
