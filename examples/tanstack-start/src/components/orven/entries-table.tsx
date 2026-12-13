import { useEffect, useMemo, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import {
  columnSizingFeature,
  createColumnHelper,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { EllipsisIcon, EyeOffIcon, SendIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { RelativeTime } from '@/components/app/relative-time';
import { StatusBadge } from '@/components/app/status-badge';
import type { ContentEntrySummaryDto } from '@/lib/orven';
import { cn } from '@/lib/utils';

export type EntryAction = 'publish' | 'unpublish' | 'delete';

/** Sorting, selection and pagination state are absent on purpose: the API has no sort. */
const features = tableFeatures({ columnSizingFeature });
const helper = createColumnHelper<typeof features, ContentEntrySummaryDto>();
const ROW_HEIGHT = 48;
const emptyRows: ContentEntrySummaryDto[] = [];

interface Props {
  rows: ContentEntrySummaryDto[] | undefined;
  terms: readonly string[];
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  permissions: ReadonlySet<string>;
  onAction: (entry: ContentEntrySummaryDto, action: EntryAction) => void;
}

/**
 * Entries of one content type, as OrvenCMS returns them (creation order, cursor pages). TanStack
 * Virtual renders only visible rows; reaching the end of the loaded rows fetches the next cursor
 * page, so remote pagination and virtualization work together without a total count.
 */
export function EntriesTable(props: Props) {
  const { rows, terms, permissions, onAction } = props;
  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor('title', {
          header: 'Title',
          size: 420,
          cell: ({ row }) => (
            <Link
              to="/orven/content/$id"
              params={{ id: row.original.id }}
              className="block truncate font-medium hover:underline"
            >
              <HighlightMatches text={row.original.title || 'Untitled'} terms={terms} />
            </Link>
          ),
        }),
        helper.accessor('status', {
          header: 'Status',
          size: 170,
          cell: ({ row }) => (
            <span className="inline-flex items-center gap-2">
              <StatusBadge status={row.original.status} />
              {row.original.hasUnpublishedChanges && row.original.status === 'published' ? (
                <span className="text-xs text-muted-foreground">· changes</span>
              ) : null}
            </span>
          ),
        }),
        helper.accessor('slug', {
          header: 'Slug',
          size: 220,
          cell: ({ getValue }) => (
            <span className="font-mono text-xs text-muted-foreground">{getValue() ?? '—'}</span>
          ),
        }),
        helper.accessor('updatedAt', {
          header: 'Last updated',
          size: 140,
          cell: ({ getValue }) => (
            <span className="text-xs text-muted-foreground">
              <RelativeTime iso={getValue()} />
            </span>
          ),
        }),
        helper.display({
          id: 'actions',
          size: 52,
          header: () => <span className="sr-only">Actions</span>,
          cell: ({ row }) => {
            const entry = row.original;
            return (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Actions for ${entry.title}`}
                    >
                      <EllipsisIcon />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-44">
                  {entry.status !== 'published' || entry.hasUnpublishedChanges ? (
                    <DropdownMenuItem
                      disabled={!permissions.has('content:publish')}
                      onClick={() => onAction(entry, 'publish')}
                    >
                      <SendIcon />
                      Publish
                    </DropdownMenuItem>
                  ) : null}
                  {entry.status === 'published' ? (
                    <DropdownMenuItem
                      disabled={!permissions.has('content:publish')}
                      onClick={() => onAction(entry, 'unpublish')}
                    >
                      <EyeOffIcon />
                      Unpublish
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!permissions.has('content:delete')}
                    onClick={() => onAction(entry, 'delete')}
                  >
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            );
          },
        }),
      ]),
    [terms, permissions, onAction],
  );

  const table = useTable({
    features,
    columns,
    data: rows ?? emptyRows,
    getRowId: (row) => row.id,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => tableRows[index]?.id ?? index,
    overscan: 8,
    initialRect: { width: 1200, height: 900 },
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items[items.length - 1]?.index ?? -1;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = props;

  // Near the end of what is loaded: ask for the next cursor page.
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && lastIndex >= tableRows.length - 5) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, lastIndex, tableRows.length, fetchNextPage]);

  const paddingTop = items[0]?.start ?? 0;
  const paddingBottom = virtualizer.getTotalSize() - (items[items.length - 1]?.end ?? 0);
  const visibleColumns = table.getAllLeafColumns();

  return (
    <div
      ref={scrollRef}
      className="relative max-h-[calc(100svh-17rem)] min-h-64 overflow-auto border-y border-border"
    >
      <table
        className="w-full table-fixed border-collapse text-sm"
        style={{ minWidth: table.getTotalSize() }}
      >
        <colgroup>
          {visibleColumns.map((column) => (
            <col key={column.id} style={{ width: column.getSize() }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} className="border-b border-foreground/80">
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  scope="col"
                  className="h-9 px-2 text-left align-middle text-xs font-medium text-muted-foreground"
                >
                  <table.FlexRender header={header} />
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {paddingTop > 0 ? (
            <tr aria-hidden>
              <td colSpan={visibleColumns.length} style={{ height: paddingTop }} />
            </tr>
          ) : null}
          {items.map((item) => {
            const row = tableRows[item.index];
            if (!row) return null;
            return (
              <tr
                key={row.id}
                data-index={item.index}
                className="border-b border-border hover:bg-muted/50"
                style={{ height: ROW_HEIGHT }}
              >
                {row.getAllCells().map((cell) => (
                  <td key={cell.id} className={cn('truncate px-2 align-middle')}>
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            );
          })}
          {paddingBottom > 0 ? (
            <tr aria-hidden>
              <td colSpan={visibleColumns.length} style={{ height: paddingBottom }} />
            </tr>
          ) : null}
        </tbody>
      </table>
      {isFetchingNextPage ? (
        <p className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground">
          <Spinner className="size-3" /> Loading more…
        </p>
      ) : null}
    </div>
  );
}
