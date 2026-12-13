import type { DashboardData, SearchHit } from '../../lib/types';
import type { ServiceContext } from '../context.server';
import { promoteDueScheduled } from './content.service';

const DAY = 86_400_000;

/** Monday 00:00 UTC of the week containing `date`. */
export function weekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - day * DAY);
}

/** Every figure on the dashboard is computed from the database at request time. */
export function getDashboard(ctx: ServiceContext, weeks = 12): DashboardData {
  promoteDueScheduled(ctx);
  const ws = ctx.workspace.id;
  const now = ctx.now();
  const counts = ctx.repo.content.countByStatus(ws);
  const all = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const firstWeek = new Date(weekStart(now).getTime() - (weeks - 1) * 7 * DAY);
  const buckets = Array.from({ length: weeks }, (_, i) => ({
    weekStart: new Date(firstWeek.getTime() + i * 7 * DAY).toISOString().slice(0, 10),
    count: 0,
  }));
  const since90 = new Date(now.getTime() - 90 * DAY).toISOString();
  let viewsLast90 = 0;
  for (const row of ctx.repo.content.publishedSince(
    ws,
    firstWeek < new Date(since90) ? firstWeek.toISOString() : since90,
  )) {
    const index = Math.floor((Date.parse(row.publishedAt) - firstWeek.getTime()) / (7 * DAY));
    const bucket = buckets[index];
    if (bucket) bucket.count += 1;
    if (row.publishedAt >= since90) viewsLast90 += row.views;
  }

  return {
    totals: { ...counts, all },
    recentlyEdited: ctx.repo.content.recentlyEdited(ws, 6),
    recentActivity: ctx.repo.activity.recent(ws, 8),
    topByViews: ctx.repo.content.topByViews(ws, 6),
    upcoming: ctx.repo.content.byStatus(ws, 'scheduled', 5, 'asc'),
    inReview: ctx.repo.content.byStatus(ws, 'in_review', 5, 'desc'),
    publishedByWeek: buckets,
    viewsLast90,
    typeBreakdown: ctx.repo.content.countByType(ws),
  };
}

export function globalSearch(ctx: ServiceContext, q: string): SearchHit[] {
  const query = q.trim();
  if (query.length === 0) return [];
  const needle = query.toLowerCase();
  const ws = ctx.workspace.id;
  const content = ctx.repo.content.search(ws, query, 8);
  const media = ctx.repo.media
    .list(ws, { q: query })
    .slice(0, 4)
    .map((m): SearchHit => ({ kind: 'media', id: m.id, title: m.title, subtitle: m.filename }));
  const collections = ctx.repo.collections
    .list(ws)
    .filter((c) => c.name.toLowerCase().includes(needle))
    .slice(0, 3)
    .map((c): SearchHit => ({
      kind: 'collection',
      id: c.id,
      title: c.name,
      subtitle: `${c.entryCount} entries`,
    }));
  const authors = ctx.repo.authors
    .list(ws)
    .filter((a) => a.name.toLowerCase().includes(needle))
    .slice(0, 3)
    .map((a): SearchHit => ({
      kind: 'author',
      id: a.id,
      title: a.name,
      subtitle: `${a.entryCount} entries`,
    }));
  return [...content, ...collections, ...authors, ...media];
}
