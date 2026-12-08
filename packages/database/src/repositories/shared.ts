import type { Page, PageRequest } from '@orven/gastronomy';
import type { SelectQueryBuilder } from 'kysely';

/** Applies keyset pagination on the time-ordered UUIDv7 primary key. */
export async function paginate<DB, TB extends keyof DB, O extends { id: string }>(
  query: SelectQueryBuilder<DB, TB, O>,
  idColumn: string,
  page: PageRequest,
): Promise<Page<O>> {
  // Kysely cannot type a dynamic column reference generically; the column is a
  // compile-time constant supplied by each repository.
  const ref = idColumn as never;
  let paged = query.orderBy(ref, 'asc').limit(page.limit + 1);
  if (page.cursor !== undefined) paged = paged.where(ref, '>', page.cursor as never);
  const rows = await paged.execute();
  const hasMore = rows.length > page.limit;
  const items = hasMore ? rows.slice(0, page.limit) : rows;
  return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
}
