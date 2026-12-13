import { Link } from '@tanstack/react-router';
import {
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
} from '@tanstack/react-table';
import { Checkbox } from '@/components/ui/checkbox';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { StatusBadge } from '@/components/app/status-badge';
import { CONTENT_TYPE_LABELS } from '@/lib/domain';
import { formatDate } from '@/lib/format';
import type { ContentListRow } from '@/lib/types';
import { RowActions } from './row-actions';

/**
 * Table features are registered once at module scope (Table v9 tree-shakes everything else).
 * Sorting and pagination run on the server (`manualSorting`, `manualPagination`); the table
 * keeps their state in sync with the URL. Selection, visibility and sizing are client state.
 */
export const contentTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
});

/** Columns close over the search terms (for highlighting) and are rebuilt when they change. */
const helper = createColumnHelper<typeof contentTableFeatures, ContentListRow>();

export const COLUMN_LABELS: Record<string, string> = {
  title: 'Title',
  status: 'Status',
  type: 'Content type',
  author: 'Author',
  category: 'Category',
  updatedAt: 'Last updated',
  createdAt: 'Created',
};

export function buildContentColumns(terms: readonly string[]) {
  return helper.columns([
    helper.display({
      id: 'select',
      size: 40,
      enableResizing: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          aria-label="Select all rows on this page"
          checked={
            table.getIsAllPageRowsSelected()
              ? true
              : table.getIsSomePageRowsSelected()
                ? 'indeterminate'
                : false
          }
          onCheckedChange={(checked) => table.toggleAllPageRowsSelected(checked === true)}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          aria-label={`Select “${row.original.title}”`}
          checked={row.getIsSelected()}
          onCheckedChange={(checked) => row.toggleSelected(checked === true)}
        />
      ),
    }),
    helper.accessor('title', {
      id: 'title',
      header: 'Title',
      size: 380,
      minSize: 200,
      enableHiding: false,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <Link
            to="/content/$id"
            params={{ id: row.original.id }}
            className="truncate font-medium underline-offset-4 hover:underline"
          >
            <HighlightMatches text={row.original.title} terms={terms} />
          </Link>
          <span className="truncate text-xs text-muted-foreground">
            /<HighlightMatches text={row.original.slug} terms={terms} />
          </span>
        </div>
      ),
    }),
    helper.accessor('status', {
      id: 'status',
      header: 'Status',
      size: 130,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    helper.accessor('type', {
      id: 'type',
      header: 'Content type',
      size: 130,
      cell: ({ getValue }) => CONTENT_TYPE_LABELS[getValue()],
    }),
    helper.accessor('authorName', {
      id: 'author',
      header: 'Author',
      size: 170,
      cell: ({ getValue }) => <HighlightMatches text={getValue()} terms={terms} />,
    }),
    helper.accessor('categoryName', {
      id: 'category',
      header: 'Category',
      size: 160,
      cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">None</span>,
    }),
    helper.accessor('updatedAt', {
      id: 'updatedAt',
      header: 'Last updated',
      size: 130,
      cell: ({ getValue }) => <span className="num text-xs">{formatDate(getValue())}</span>,
    }),
    helper.accessor('createdAt', {
      id: 'createdAt',
      header: 'Created',
      size: 120,
      cell: ({ getValue }) => <span className="num text-xs">{formatDate(getValue())}</span>,
    }),
    helper.display({
      id: 'actions',
      size: 48,
      enableResizing: false,
      enableHiding: false,
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => <RowActions row={row.original} />,
    }),
  ]);
}
