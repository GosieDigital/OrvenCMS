import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  columnFilteringFeature,
  createColumnHelper,
  createFilteredRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import type {
  CellData,
  ColumnHelper,
  RowData,
  SortingState,
  TableFeatures,
} from '@tanstack/react-table';
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Client-side table for small, fully loaded lists (taxonomy, authors, people). Unlike the
 * content list, sorting and filtering run in the browser through Table v9's sorted and
 * filtered row models.
 */
export const clientTableFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortFns,
  filterFns,
});

export type ClientTableFeatures = typeof clientTableFeatures;

export function clientColumnHelper<TData extends RowData>() {
  return createColumnHelper<ClientTableFeatures, TData>();
}

/** Columns as `clientColumnHelper<T>().columns([...])` returns them. */
export type ClientColumns<TData extends RowData> = ReturnType<
  ColumnHelper<ClientTableFeatures, TData>['columns']
>;

export function ClientTable<TData extends RowData>({
  data,
  columns,
  globalFilter,
  initialSorting = [],
  getRowId,
  empty,
  caption,
}: {
  data: TData[];
  columns: ClientColumns<TData>;
  globalFilter?: string;
  initialSorting?: SortingState;
  getRowId: (row: TData) => string;
  empty: ReactNode;
  caption: string;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const table = useTable({
    features: clientTableFeatures,
    columns,
    data,
    getRowId,
    state: { sorting, globalFilter: globalFilter ?? '' },
    onSortingChange: setSorting,
    globalFilterFn: 'includesString',
  });
  const rows = table.getRowModel().rows;

  return (
    <div className="overflow-x-auto border-y border-border">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/50">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={
                      sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined
                    }
                    className={cn(
                      'h-9 px-3 text-left text-xs font-medium whitespace-nowrap text-muted-foreground',
                      header.column.columnDef.meta?.align === 'right' && 'text-right',
                    )}
                  >
                    {canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn(
                          'inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
                          header.column.columnDef.meta?.align === 'right' && 'flex-row-reverse',
                        )}
                      >
                        <table.FlexRender header={header} />
                        {sorted === 'asc' ? (
                          <ArrowUpIcon className="size-3" aria-hidden />
                        ) : sorted === 'desc' ? (
                          <ArrowDownIcon className="size-3" aria-hidden />
                        ) : (
                          <ChevronsUpDownIcon className="size-3 opacity-40" aria-hidden />
                        )}
                      </button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={table.getAllLeafColumns().length}
                className="px-3 py-10 text-center text-muted-foreground"
              >
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id} className="border-t border-border hover:bg-muted/40">
                {row.getAllCells().map((cell) => (
                  <td
                    key={cell.id}
                    className={cn(
                      'h-11 px-3 align-middle',
                      cell.column.columnDef.meta?.align === 'right' && 'num text-right',
                    )}
                  >
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

declare module '@tanstack/react-table' {
  // Declaration merging must repeat the original type parameters exactly.

  interface ColumnMeta<
    TFeatures extends TableFeatures,
    TData extends RowData,
    TValue extends CellData = CellData,
  > {
    /** Right-aligns numeric columns (header and cells). */
    align?: 'right';
  }
}
