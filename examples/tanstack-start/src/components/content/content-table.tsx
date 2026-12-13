import { useMemo, useRef, useState } from 'react';
import { useTable } from '@tanstack/react-table';
import type {
  ColumnSizingState,
  RowSelectionState,
  SortingState,
  Updater,
  ColumnVisibilityState as VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ContentSortColumn } from '@/lib/domain';
import { SORTABLE_CONTENT_COLUMNS } from '@/lib/domain';
import type { ContentListRow } from '@/lib/types';
import { buildContentColumns, contentTableFeatures } from './columns';

const emptyRows: ContentListRow[] = [];
const ROW_HEIGHT = 52;

function resolve<T>(updater: Updater<T>, previous: T): T {
  return typeof updater === 'function' ? (updater as (old: T) => T)(previous) : updater;
}

export interface ContentTableProps {
  rows: ContentListRow[] | undefined;
  total: number;
  pageIndex: number;
  pageSize: number;
  sort: ContentSortColumn;
  dir: 'asc' | 'desc';
  terms: readonly string[];
  rowSelection: RowSelectionState;
  onRowSelectionChange: (next: RowSelectionState) => void;
  columnVisibility: VisibilityState;
  onColumnVisibilityChange: (next: VisibilityState) => void;
  onSortChange: (sort: ContentSortColumn, dir: 'asc' | 'desc') => void;
  busy: boolean;
}

/**
 * The content table. Table v9 owns header/cell rendering, selection, visibility and column
 * sizing; the server owns sorting and pagination (state mirrored from the URL); TanStack
 * Virtual renders only the rows in view, so a 250-row page scrolls like a 25-row one.
 */
export function ContentTable(props: ContentTableProps) {
  const { rows, total, pageIndex, pageSize, sort, dir, terms } = props;
  const columns = useMemo(() => buildContentColumns(terms), [terms]);
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const sorting: SortingState = useMemo(() => [{ id: sort, desc: dir === 'desc' }], [sort, dir]);

  const table = useTable({
    features: contentTableFeatures,
    columns,
    data: rows ?? emptyRows,
    getRowId: (row) => row.id,
    rowCount: total,
    manualSorting: true,
    manualPagination: true,
    enableSortingRemoval: false,
    columnResizeMode: 'onChange',
    state: {
      sorting,
      pagination: { pageIndex, pageSize },
      rowSelection: props.rowSelection,
      columnVisibility: props.columnVisibility,
      columnSizing,
    },
    onSortingChange: (updater) => {
      const [next] = resolve(updater, sorting);
      if (next && (SORTABLE_CONTENT_COLUMNS as readonly string[]).includes(next.id)) {
        props.onSortChange(next.id as ContentSortColumn, next.desc ? 'desc' : 'asc');
      }
    },
    onRowSelectionChange: (updater) =>
      props.onRowSelectionChange(resolve(updater, props.rowSelection)),
    onColumnVisibilityChange: (updater) =>
      props.onColumnVisibilityChange(resolve(updater, props.columnVisibility)),
    onColumnSizingChange: setColumnSizing,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => tableRows[index]?.id ?? index,
    overscan: 8,
    // Server render and first paint: draw the first rows so the page isn't blank before JS.
    initialRect: { width: 1200, height: 900 },
  });
  const items = virtualizer.getVirtualItems();
  const paddingTop = items[0]?.start ?? 0;
  const paddingBottom = virtualizer.getTotalSize() - (items[items.length - 1]?.end ?? 0);
  const visibleColumns = table.getVisibleLeafColumns();

  return (
    <div
      ref={scrollRef}
      className={cn(
        'relative max-h-[calc(100svh-17rem)] min-h-64 overflow-auto border-y border-border transition-opacity',
        props.busy && 'opacity-70',
      )}
      aria-busy={props.busy}
    >
      <table
        className="w-full table-fixed border-collapse text-sm"
        style={{ minWidth: table.getTotalSize() }}
        aria-rowcount={total + 1}
      >
        <colgroup>
          {visibleColumns.map((column) => (
            <col key={column.id} style={{ width: column.getSize() }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} className="border-b border-foreground/80">
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const canSort = (SORTABLE_CONTENT_COLUMNS as readonly string[]).includes(
                  header.column.id,
                );
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={
                      sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined
                    }
                    className="group/th relative h-9 px-2 text-left align-middle text-xs font-medium text-muted-foreground"
                  >
                    {canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="-mx-1 inline-flex items-center gap-1 px-1 py-0.5 hover:text-foreground"
                      >
                        <table.FlexRender header={header} />
                        {sorted === 'asc' ? (
                          <ArrowUpIcon className="size-3 text-foreground" aria-hidden />
                        ) : sorted === 'desc' ? (
                          <ArrowDownIcon className="size-3 text-foreground" aria-hidden />
                        ) : (
                          <ChevronsUpDownIcon
                            className="size-3 opacity-0 group-hover/th:opacity-60"
                            aria-hidden
                          />
                        )}
                      </button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                    {header.column.getCanResize() ? (
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Resize ${header.column.id} column`}
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        onDoubleClick={() => header.column.resetSize()}
                        className={cn(
                          'absolute top-1.5 right-0 bottom-1.5 w-1 cursor-col-resize touch-none bg-border opacity-0 select-none group-hover/th:opacity-100',
                          header.column.getIsResizing() && 'bg-primary opacity-100',
                        )}
                      />
                    ) : null}
                  </th>
                );
              })}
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
                aria-rowindex={pageIndex * pageSize + item.index + 2}
                aria-selected={row.getIsSelected()}
                className="border-b border-border hover:bg-muted/50 aria-selected:bg-primary/5"
                style={{ height: ROW_HEIGHT }}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="truncate px-2 align-middle">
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
    </div>
  );
}
