import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDebouncer } from '@tanstack/react-pacer';
import { SearchIcon, XIcon } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { MultiFilter } from '@/components/content/content-filters';
import { ACTION_VERBS } from '@/components/shell/app-header';
import { ACTIVITY_ACTIONS, ACTIVITY_SUBJECTS, oneOrMany } from '@/lib/domain';
import type { ActivityAction, ActivitySubject } from '@/lib/domain';
import { formatDate, formatNumber } from '@/lib/format';
import { activityQuery } from '@/lib/queries';
import { searchTerms } from '@/lib/search-terms';
import type { ActivityItem } from '@/lib/types';
import { cn } from '@/lib/utils';

const searchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  action: oneOrMany(z.enum(ACTIVITY_ACTIONS)).optional().catch(undefined),
  subject: oneOrMany(z.enum(ACTIVITY_SUBJECTS)).optional().catch(undefined),
});

const ACTION_LABELS = Object.fromEntries(
  ACTIVITY_ACTIONS.map((a) => [a, a.charAt(0).toUpperCase() + a.slice(1)]),
) as Record<ActivityAction, string>;

const SUBJECT_LABELS: Record<ActivitySubject, string> = {
  content: 'Content',
  media: 'Media',
  collection: 'Collections',
  category: 'Categories',
  tag: 'Tags',
  user: 'Members',
  workspace: 'Workspace',
};

export const Route = createFileRoute('/_app/activity')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({
    q: search.q,
    actions: search.action,
    subjectTypes: search.subject,
  }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureInfiniteQueryData(activityQuery(context.workspaceId, deps)),
  staticData: { crumb: 'Activity Log' },
  head: () => ({ meta: [{ title: 'Activity Log · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: ActivityPage,
});

type Row =
  { kind: 'day'; key: string; label: string } | { kind: 'item'; key: string; item: ActivityItem };

const ITEM_HEIGHT = 56;
const DAY_HEIGHT = 40;

function ActivityPage() {
  const { workspaceId } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const filters = { q: search.q, actions: search.action, subjectTypes: search.subject };
  const query = useInfiniteQuery(activityQuery(workspaceId, filters));
  const [text, setText] = useState(search.q ?? '');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => setText(search.q ?? ''), [search.q]);

  const searchDebouncer = useDebouncer(
    (value: string) =>
      void navigate({
        search: (prev) => ({ ...prev, q: value.trim() || undefined }),
        replace: true,
      }),
    { wait: 300, key: 'activity-search' },
  );

  /** Pages flatten into one list with a heading row whenever the day changes. */
  const rows = useMemo(() => {
    const out: Row[] = [];
    let day = '';
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        const itemDay = item.createdAt.slice(0, 10);
        if (itemDay !== day) {
          day = itemDay;
          out.push({ kind: 'day', key: `day-${itemDay}`, label: formatDate(item.createdAt) });
        }
        out.push({ kind: 'item', key: item.id, item });
      }
    }
    return out;
  }, [query.data]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === 'day' ? DAY_HEIGHT : ITEM_HEIGHT),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 10,
    initialRect: { width: 1000, height: 640 },
  });
  const virtualItems = virtualizer.getVirtualItems();
  const lastVisible = virtualItems.at(-1)?.index ?? 0;

  // Load the next page when the reader scrolls near the end of what is loaded.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (lastVisible >= rows.length - 20 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [lastVisible, rows.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const total = query.data?.pages[0]?.total ?? 0;
  const loaded = rows.filter((r) => r.kind === 'item').length;
  const terms = searchTerms(search.q ?? '');
  const filtered = Boolean(search.q || search.action || search.subject);

  return (
    <Page>
      <PageHeader
        title="Activity Log"
        description="Every change in this workspace, newest first. Pages load as you scroll; only the visible rows are rendered."
      />
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              searchDebouncer.maybeExecute(event.target.value);
            }}
            placeholder="Search by subject"
            aria-label="Search activity"
          />
        </InputGroup>
        <MultiFilter
          label="Action"
          values={search.action}
          options={ACTIVITY_ACTIONS}
          labels={ACTION_LABELS}
          onChange={(action) =>
            void navigate({ search: (prev) => ({ ...prev, action }), replace: true })
          }
        />
        <MultiFilter
          label="Subject"
          values={search.subject}
          options={ACTIVITY_SUBJECTS}
          labels={SUBJECT_LABELS}
          onChange={(subject) =>
            void navigate({ search: (prev) => ({ ...prev, subject }), replace: true })
          }
        />
        {filtered ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              searchDebouncer.cancel();
              setText('');
              void navigate({ search: {}, replace: true });
            }}
          >
            <XIcon data-icon="inline-start" />
            Clear
          </Button>
        ) : null}
        <p
          className="num ml-auto flex items-center gap-2 text-xs text-muted-foreground"
          aria-live="polite"
        >
          {query.isFetching ? <Spinner className="size-3" /> : null}
          {query.isSuccess
            ? `${formatNumber(loaded)} of ${formatNumber(total)} events loaded`
            : null}
        </p>
      </div>

      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {filtered
            ? 'No activity matches these filters.'
            : 'Nothing has happened in this workspace yet.'}
        </p>
      ) : (
        <div
          ref={scrollRef}
          className="h-[calc(100dvh-15rem)] min-h-96 overflow-y-auto border-y border-border"
          role="feed"
          aria-busy={query.isFetchingNextPage}
          aria-label="Activity"
        >
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualItems.map((virtual) => {
              const row = rows[virtual.index];
              if (!row) return null;
              return (
                <div
                  key={virtual.key}
                  className="absolute top-0 left-0 w-full"
                  style={{ height: virtual.size, transform: `translateY(${virtual.start}px)` }}
                >
                  {row.kind === 'day' ? (
                    <h2 className="num flex h-full items-end border-b border-border bg-background px-3 pb-1.5 text-xs font-medium text-muted-foreground">
                      {row.label}
                    </h2>
                  ) : (
                    <ActivityRow item={row.item} terms={terms} />
                  )}
                </div>
              );
            })}
          </div>
          {query.isFetchingNextPage ? (
            <p className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground">
              <Spinner className="size-3" /> Loading older events…
            </p>
          ) : !query.hasNextPage ? (
            <p className="py-3 text-center text-xs text-muted-foreground">Start of the log.</p>
          ) : null}
        </div>
      )}
    </Page>
  );
}

function ActivityRow({ item, terms }: { item: ActivityItem; terms: string[] }) {
  const label = <HighlightMatches text={item.subjectLabel} terms={terms} />;
  const time = new Date(item.createdAt).toISOString().slice(11, 16);
  return (
    <article className="flex h-full items-center gap-4 border-b border-border px-3 text-sm">
      <time dateTime={item.createdAt} className="num w-12 shrink-0 text-xs text-muted-foreground">
        {time}
      </time>
      <span
        className={cn(
          'w-24 shrink-0 text-xs tracking-wide uppercase',
          item.action === 'deleted' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {item.action}
      </span>
      <p className="min-w-0 flex-1 truncate">
        <span className="font-medium">{item.actor?.name ?? 'System'}</span>{' '}
        {ACTION_VERBS[item.action]} <SubjectLink item={item}>{label}</SubjectLink>
        {item.detail ? <span className="text-muted-foreground"> · {item.detail}</span> : null}
      </p>
      <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground sm:block">
        {SUBJECT_LABELS[item.subjectType]}
      </span>
    </article>
  );
}

/** Links to the subject when it still exists and has a page; deleted subjects stay plain text. */
function SubjectLink({ item, children }: { item: ActivityItem; children: ReactNode }) {
  const className = 'underline-offset-2 hover:underline';
  if (!item.subjectId || item.action === 'deleted')
    return <span className="text-muted-foreground">{children}</span>;
  switch (item.subjectType) {
    case 'content':
      return (
        <Link to="/content/$id" params={{ id: item.subjectId }} className={className}>
          {children}
        </Link>
      );
    case 'collection':
      return (
        <Link to="/collections/$id" params={{ id: item.subjectId }} className={className}>
          {children}
        </Link>
      );
    case 'media':
      return (
        <Link to="/media" search={{ file: item.subjectId }} className={className}>
          {children}
        </Link>
      );
    case 'category':
      return (
        <Link to="/content" search={{ category: item.subjectId }} className={className}>
          {children}
        </Link>
      );
    case 'tag':
      return (
        <Link to="/content" search={{ tag: item.subjectId }} className={className}>
          {children}
        </Link>
      );
    case 'user':
      return (
        <Link to="/users" className={className}>
          {children}
        </Link>
      );
    default:
      return <span>{children}</span>;
  }
}
