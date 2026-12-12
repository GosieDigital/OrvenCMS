import { useMemo, useState } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { SearchIcon } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ClientTable, clientColumnHelper } from '@/components/app/client-table';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { formatCompact, formatDate, formatNumber, initials } from '@/lib/format';
import { authorsQuery } from '@/lib/queries';
import { searchTerms } from '@/lib/search-terms';
import type { AuthorSummary } from '@/lib/types';

export const Route = createFileRoute('/_app/authors')({
  loader: ({ context }) => context.queryClient.ensureQueryData(authorsQuery(context.workspaceId)),
  staticData: { crumb: 'Authors' },
  head: () => ({ meta: [{ title: 'Authors · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: AuthorsPage,
});

function AuthorsPage() {
  const { workspaceId } = Route.useRouteContext();
  const query = useQuery(authorsQuery(workspaceId));
  const [filter, setFilter] = useState('');
  const authors = query.data ?? [];

  const columns = useMemo(() => {
    const terms = searchTerms(filter);
    const helper = clientColumnHelper<AuthorSummary>();
    return helper.columns([
      helper.accessor('name', {
        header: 'Author',
        cell: (info) => (
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center bg-muted font-mono text-xs"
            >
              {initials(info.getValue())}
            </span>
            <div className="min-w-0">
              <Link
                to="/content"
                search={{ author: info.row.original.id }}
                className="block truncate font-medium hover:underline"
              >
                <HighlightMatches text={info.getValue()} terms={terms} />
              </Link>
              <span className="block truncate text-xs text-muted-foreground">
                <HighlightMatches text={info.row.original.email} terms={terms} />
              </span>
            </div>
          </div>
        ),
      }),
      helper.accessor('bio', {
        header: 'Bio',
        enableSorting: false,
        cell: (info) => (
          <span className="line-clamp-2 max-w-sm text-xs text-muted-foreground">
            {info.getValue() || '—'}
          </span>
        ),
      }),
      helper.accessor('entryCount', {
        header: 'Entries',
        meta: { align: 'right' },
        cell: (info) => formatNumber(info.getValue()),
      }),
      helper.accessor('publishedCount', {
        header: 'Published',
        meta: { align: 'right' },
        cell: (info) => formatNumber(info.getValue()),
      }),
      helper.accessor('draftCount', {
        header: 'Drafts',
        meta: { align: 'right' },
        cell: (info) => formatNumber(info.getValue()),
      }),
      helper.accessor('totalViews', {
        header: 'Views',
        meta: { align: 'right' },
        cell: (info) => (
          <span title={formatNumber(info.getValue())}>{formatCompact(info.getValue())}</span>
        ),
      }),
      helper.accessor((row) => row.lastPublishedAt ?? '', {
        id: 'lastPublishedAt',
        header: 'Last published',
        cell: (info) => (
          <span className="num text-muted-foreground">
            {info.row.original.lastPublishedAt
              ? formatDate(info.row.original.lastPublishedAt)
              : 'Never'}
          </span>
        ),
      }),
      helper.accessor((row) => (row.userId ? 'Member' : 'Contributor'), {
        id: 'account',
        header: 'Account',
        cell: (info) => <span className="text-xs text-muted-foreground">{info.getValue()}</span>,
      }),
    ]);
  }, [filter]);

  const totals = authors.reduce(
    (acc, a) => ({ entries: acc.entries + a.entryCount, views: acc.views + a.totalViews }),
    { entries: 0, views: 0 },
  );

  return (
    <Page>
      <PageHeader
        title="Authors"
        description="Bylines are shared by every workspace; the counts here are for this workspace. An author can be a member or an outside contributor without an account."
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="w-full max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by name or email"
            aria-label="Filter authors"
          />
        </InputGroup>
        <dl className="num flex gap-4 text-xs text-muted-foreground">
          <div className="flex gap-1">
            <dt className="sr-only">Authors</dt>
            <dd>{formatNumber(authors.length)} authors</dd>
          </div>
          <div className="flex gap-1 border-l border-border pl-4">
            <dt className="sr-only">Entries</dt>
            <dd>{formatNumber(totals.entries)} entries</dd>
          </div>
          <div className="flex gap-1 border-l border-border pl-4">
            <dt className="sr-only">Views</dt>
            <dd>{formatCompact(totals.views)} views</dd>
          </div>
        </dl>
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <ClientTable
          caption="Authors"
          data={authors}
          columns={columns}
          globalFilter={filter}
          initialSorting={[{ id: 'entryCount', desc: true }]}
          getRowId={(row) => row.id}
          empty={filter ? `No authors match “${filter}”.` : 'No authors yet.'}
        />
      )}
    </Page>
  );
}
