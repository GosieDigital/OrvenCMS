import { useMemo, useRef, useState } from 'react';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import type { SortingState } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { SimpleSelect } from '@/components/app/simple-select';
import { formatNumber } from '@/lib/format';

interface DemoRow {
  id: number;
  dish: string;
  station: string;
  covers: number;
  margin: number;
}

const DISHES = [
  'Mussels',
  'Sourdough',
  'Turbot',
  'Rhubarb tart',
  'Oysters',
  'Lamb neck',
  'Quince',
  'Crab toast',
];
const STATIONS = ['Larder', 'Grill', 'Pastry', 'Sauce', 'Bar'];

/** Deterministic pseudo-random rows so the demo is the same on every visit. */
function makeRows(count: number): DemoRow[] {
  let seed = 42;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    dish: `${DISHES[Math.floor(next() * DISHES.length)] ?? 'Dish'} #${i + 1}`,
    station: STATIONS[Math.floor(next() * STATIONS.length)] ?? 'Larder',
    covers: Math.floor(next() * 400),
    margin: Math.round(next() * 7000) / 100,
  }));
}

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});
const helper = createColumnHelper<typeof features, DemoRow>();
const columns = helper.columns([
  helper.accessor('id', { header: '#' }),
  helper.accessor('dish', { header: 'Dish' }),
  helper.accessor('station', { header: 'Station' }),
  helper.accessor('covers', { header: 'Covers' }),
  helper.accessor('margin', { header: 'Margin %', cell: (info) => info.getValue().toFixed(2) }),
]);

/** Column widths; sizing is static here, so the column sizing feature isn't registered. */
const WIDTHS: Record<string, number> = {
  id: 80,
  dish: 260,
  station: 140,
  covers: 120,
  margin: 120,
};

const SIZES = [
  { value: '1000', label: '1,000 rows' },
  { value: '10000', label: '10,000 rows' },
  { value: '100000', label: '100,000 rows' },
];
const ROW = 32;

/**
 * TanStack Table sorts the whole dataset in the browser; TanStack Virtual renders only the
 * rows in view. The counter shows how few DOM rows exist at any time.
 */
export function VirtualTableDemo() {
  const [size, setSize] = useState('10000');
  const data = useMemo(() => makeRows(Number(size)), [size]);
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useTable({
    features,
    columns,
    data,
    state: { sorting },
    onSortingChange: setSorting,
  });
  const rows = table.getRowModel().rows;
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
    overscan: 12,
    initialRect: { width: 800, height: 400 },
  });
  const items = virtualizer.getVirtualItems();
  const before = items[0]?.start ?? 0;
  const after = virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SimpleSelect
          size="sm"
          ariaLabel="Dataset size"
          className="w-36"
          value={size}
          options={SIZES}
          onChange={(v) => v && setSize(v)}
        />
        <p className="num text-xs text-muted-foreground" aria-live="polite">
          {formatNumber(rows.length)} rows sorted in memory · {formatNumber(items.length)} rendered
        </p>
      </div>
      <div ref={scrollRef} className="h-96 overflow-auto border-y border-border">
        <table className="w-full table-fixed text-sm">
          <caption className="sr-only">Generated rows for the virtualization demo</caption>
          <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      style={{ width: WIDTHS[header.column.id] }}
                      aria-sort={
                        sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : undefined
                      }
                      className="px-3 py-2 text-left font-medium"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-foreground"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <table.FlexRender header={header} />
                        {sorted === 'asc' ? <ArrowUpIcon className="size-3" /> : null}
                        {sorted === 'desc' ? <ArrowDownIcon className="size-3" /> : null}
                      </button>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {before > 0 ? (
              <tr aria-hidden style={{ height: before }}>
                <td colSpan={columns.length} />
              </tr>
            ) : null}
            {items.map((item) => {
              const row = rows[item.index];
              if (!row) return null;
              return (
                <tr key={row.id} style={{ height: ROW }} className="border-t border-border">
                  {row.getAllCells().map((cell) => (
                    <td key={cell.id} className="num truncate px-3">
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              );
            })}
            {after > 0 ? (
              <tr aria-hidden style={{ height: after }}>
                <td colSpan={columns.length} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
