import { useEffect, useRef, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebouncer } from '@tanstack/react-pacer';
import { useHotkey } from '@tanstack/react-hotkeys';
import type { RowSelectionState } from '@tanstack/react-table';
import {
  ArchiveIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns3Icon,
  EyeOffIcon,
  FileTextIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Spinner } from '@/components/ui/spinner';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { Page, PageHeader } from '@/components/app/page-header';
import { SimpleSelect } from '@/components/app/simple-select';
import { ContentFilters, hasActiveFilters } from '@/components/content/content-filters';
import { ContentTable } from '@/components/content/content-table';
import { COLUMN_LABELS } from '@/components/content/columns';
import { useBulkContent } from '@/components/content/use-content-mutations';
import { appHotkeys } from '@/integrations/hotkeys';
import {
  DEFAULT_CONTENT_SORT,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  contentListSearchSchema,
} from '@/lib/domain';
import type { BulkAction, ContentListSearch } from '@/lib/domain';
import { formatNumber } from '@/lib/format';
import { contentListQuery, lookupsQuery } from '@/lib/queries';
import { searchTerms } from '@/lib/search-terms';

export const Route = createFileRoute('/_app/content/')({
  validateSearch: contentListSearchSchema,
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context, deps }) => {
    void context.queryClient.prefetchQuery(lookupsQuery(context.workspaceId));
    await context.queryClient.ensureQueryData(contentListQuery(context.workspaceId, deps.search));
  },
  staticData: { crumb: 'Content' },
  head: () => ({ meta: [{ title: 'Content · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: ContentPage,
});

const HIDEABLE_COLUMNS = ['status', 'type', 'author', 'category', 'updatedAt', 'createdAt'];
const VISIBILITY_STORAGE_KEY = 'orven.content.columns';
const BULK_LABELS: Record<Exclude<BulkAction, 'delete'>, string> = {
  publish: 'Publish',
  unpublish: 'Unpublish',
  archive: 'Archive',
};

function ContentPage() {
  const { workspaceId } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  const list = useQuery({
    ...contentListQuery(workspaceId, search),
    placeholderData: keepPreviousData,
  });
  const lookups = useQuery(lookupsQuery(workspaceId));

  const setSearch = (patch: Partial<ContentListSearch>, opts?: { replace?: boolean }) =>
    navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: opts?.replace,
      resetScroll: false,
    });

  /* Search box: local text, pushed to the URL once typing pauses (Pacer). */
  const [text, setText] = useState(search.q ?? '');
  const searchRef = useRef<HTMLInputElement>(null);
  const debouncer = useDebouncer(
    (value: string) =>
      setSearch({ q: value.trim() || undefined, page: undefined }, { replace: true }),
    { wait: 250, key: 'content-search' },
    (state) => ({ isPending: state.isPending }),
  );
  useEffect(() => {
    // Back/forward or "Clear all" changed the URL: follow it unless the reader is mid-typing.
    if (!debouncer.state.isPending) setText(search.q ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.q]);
  useHotkey(appHotkeys['list.search'], () => searchRef.current?.focus());

  /* Selection survives paging; it resets when the filters change what the list means. */
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const filterKey = JSON.stringify({
    ...search,
    page: undefined,
    sort: undefined,
    dir: undefined,
    size: undefined,
  });
  useEffect(() => setRowSelection({}), [filterKey]);
  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id]);

  /* Column visibility persists per browser. Read after mount so SSR markup matches. */
  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(VISIBILITY_STORAGE_KEY);
      if (stored) setColumnVisibility(JSON.parse(stored) as Record<string, boolean>);
    } catch {
      // ignore corrupt preferences
    }
  }, []);
  const updateVisibility = (next: Record<string, boolean>) => {
    setColumnVisibility(next);
    window.localStorage.setItem(VISIBILITY_STORAGE_KEY, JSON.stringify(next));
  };

  const [confirmDelete, setConfirmDelete] = useState(false);
  const bulk = useBulkContent(() => setRowSelection({}));

  const sort = search.sort ?? DEFAULT_CONTENT_SORT.sort;
  const dir = search.dir ?? DEFAULT_CONTENT_SORT.dir;
  const pageSize = search.size ?? DEFAULT_PAGE_SIZE;
  const data = list.data;
  const page = data?.page ?? search.page ?? 1;
  const pageCount = data?.pageCount ?? 1;
  const total = data?.total ?? 0;
  const filtered = hasActiveFilters(search);
  const terms = searchTerms(search.q);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <Page>
      <PageHeader
        title="Content"
        description="Every entry in this workspace. Search, filter and sort live in the address bar, so any view can be bookmarked or shared."
        actions={
          <Button render={<Link to="/content/new" />}>
            <PlusIcon data-icon="inline-start" />
            New entry
            <AppHotkeyKbd
              id="content.new"
              className="ml-1 [&_kbd]:bg-primary-foreground/15 [&_kbd]:text-primary-foreground"
            />
          </Button>
        }
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="w-full max-w-sm">
            <InputGroupAddon>
              {debouncer.state.isPending || (list.isFetching && list.isPlaceholderData) ? (
                <Spinner aria-label="Searching" />
              ) : (
                <SearchIcon aria-hidden />
              )}
            </InputGroupAddon>
            <InputGroupInput
              ref={searchRef}
              type="search"
              aria-label="Search titles, slugs, excerpts and authors"
              placeholder="Search titles, excerpts, authors…"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                debouncer.maybeExecute(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') debouncer.flush();
                if (event.key === 'Escape' && text) {
                  setText('');
                  debouncer.maybeExecute('');
                  debouncer.flush();
                }
              }}
            />
            <InputGroupAddon align="inline-end">
              <AppHotkeyKbd id="list.search" />
            </InputGroupAddon>
          </InputGroup>
          <div className="ml-auto flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="outline" size="sm">
                    <Columns3Icon data-icon="inline-start" />
                    Columns
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                  {HIDEABLE_COLUMNS.map((id) => (
                    <DropdownMenuCheckboxItem
                      key={id}
                      checked={columnVisibility[id] !== false}
                      onCheckedChange={(checked) =>
                        updateVisibility({ ...columnVisibility, [id]: checked === true })
                      }
                    >
                      {COLUMN_LABELS[id]}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <ContentFilters
          search={search}
          lookups={lookups.data}
          onChange={(patch) => setSearch({ ...patch, page: undefined })}
          onClear={() => {
            setText('');
            debouncer.cancel();
            void navigate({
              search: (prev) => ({ sort: prev.sort, dir: prev.dir, size: prev.size }),
            });
          }}
        />
      </div>

      <section aria-label="Entries" className="flex flex-col gap-2">
        <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm">
          {selectedIds.length > 0 ? (
            <div
              className="flex flex-wrap items-center gap-2"
              role="toolbar"
              aria-label="Bulk actions"
            >
              <span className="num font-medium">{selectedIds.length} selected</span>
              <Button variant="ghost" size="xs" onClick={() => setRowSelection({})}>
                <XIcon data-icon="inline-start" />
                Clear
              </Button>
              <span aria-hidden className="h-4 w-px bg-border" />
              {(Object.keys(BULK_LABELS) as Exclude<BulkAction, 'delete'>[]).map((action) => {
                const Icon =
                  action === 'publish'
                    ? SendIcon
                    : action === 'unpublish'
                      ? EyeOffIcon
                      : ArchiveIcon;
                return (
                  <Button
                    key={action}
                    variant="outline"
                    size="xs"
                    disabled={bulk.isPending}
                    onClick={() => bulk.mutate({ ids: selectedIds, action })}
                  >
                    <Icon data-icon="inline-start" />
                    {BULK_LABELS[action]}
                  </Button>
                );
              })}
              <Button
                variant="destructive"
                size="xs"
                disabled={bulk.isPending}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground" aria-live="polite">
              {list.isPending ? (
                'Loading entries…'
              ) : (
                <>
                  <span className="num">{formatNumber(total)}</span>{' '}
                  {total === 1 ? 'entry' : 'entries'}
                  {filtered ? ' match the current filters' : ''}
                </>
              )}
            </p>
          )}
        </div>

        {list.isError && !data ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : data && data.rows.length === 0 ? (
          filtered ? (
            <Empty className="border border-dashed border-border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchIcon />
                </EmptyMedia>
                <EmptyTitle>No entries match</EmptyTitle>
                <EmptyDescription>
                  Nothing in this workspace matches the search and filters. Loosen a filter or clear
                  them all.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setText('');
                    void navigate({ search: {} });
                  }}
                >
                  Clear search and filters
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Empty className="border border-dashed border-border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileTextIcon />
                </EmptyMedia>
                <EmptyTitle>No entries yet</EmptyTitle>
                <EmptyDescription>Write the first entry for this workspace.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" render={<Link to="/content/new" />}>
                  New entry
                </Button>
              </EmptyContent>
            </Empty>
          )
        ) : (
          <>
            {list.isError ? (
              <ErrorState
                title="Showing the last loaded page"
                error={list.error}
                onRetry={() => void list.refetch()}
              />
            ) : null}
            <ContentTable
              rows={data?.rows}
              total={total}
              pageIndex={page - 1}
              pageSize={pageSize}
              sort={sort}
              dir={dir}
              terms={terms}
              rowSelection={rowSelection}
              onRowSelectionChange={setRowSelection}
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={updateVisibility}
              onSortChange={(nextSort, nextDir) =>
                setSearch({
                  sort:
                    nextSort === DEFAULT_CONTENT_SORT.sort && nextDir === DEFAULT_CONTENT_SORT.dir
                      ? undefined
                      : nextSort,
                  dir:
                    nextSort === DEFAULT_CONTENT_SORT.sort && nextDir === DEFAULT_CONTENT_SORT.dir
                      ? undefined
                      : nextDir,
                  page: undefined,
                })
              }
              busy={list.isFetching && list.isPlaceholderData}
            />
          </>
        )}

        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 pt-1 text-sm"
        >
          <p className="text-muted-foreground">
            Showing <span className="num">{formatNumber(first)}</span>–
            <span className="num">{formatNumber(last)}</span> of{' '}
            <span className="num">{formatNumber(total)}</span>
          </p>
          <div className="flex items-center gap-2">
            <label htmlFor="page-size" className="text-muted-foreground">
              Rows per page
            </label>
            <SimpleSelect
              id="page-size"
              size="sm"
              className="w-20"
              value={String(pageSize)}
              options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
              onChange={(value) => {
                const size = Number(value);
                setSearch({ size: size === DEFAULT_PAGE_SIZE ? undefined : size, page: undefined });
              }}
            />
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous page"
              disabled={page <= 1}
              onClick={() => setSearch({ page: page - 1 > 1 ? page - 1 : undefined })}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="num min-w-20 text-center">
              {page} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next page"
              disabled={page >= pageCount}
              onClick={() => setSearch({ page: page + 1 })}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        </nav>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${selectedIds.length} ${selectedIds.length === 1 ? 'entry' : 'entries'}?`}
        description="The selected entries and their collection placements are removed permanently. This cannot be undone."
        confirmLabel="Delete entries"
        onConfirm={() => bulk.mutateAsync({ ids: selectedIds, action: 'delete' })}
      />
    </Page>
  );
}
