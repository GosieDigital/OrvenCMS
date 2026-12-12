import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Query } from '@tanstack/react-query';
import { useThrottledCallback } from '@tanstack/react-pacer';
import { RefreshCwIcon, Trash2Icon, XCircleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

interface QueryRow {
  hash: string;
  key: string;
  status: string;
  fetchStatus: string;
  observers: number;
  updatedAt: number;
  stale: boolean;
}

function snapshot(queries: Query[]): QueryRow[] {
  return queries
    .map((q) => ({
      hash: q.queryHash,
      key: JSON.stringify(q.queryKey),
      status: q.state.status,
      fetchStatus: q.state.fetchStatus,
      observers: q.getObserversCount(),
      updatedAt: q.state.dataUpdatedAt,
      stale: q.isStale(),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * A live view of this tab's TanStack Query cache. It subscribes to the QueryCache and
 * re-renders at most every 250 ms (Pacer throttle), so a burst of cache events stays cheap.
 */
export function QueryInspector() {
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryCache();
  const [rows, setRows] = useState<QueryRow[]>(() => snapshot(cache.getAll()));
  const [events, setEvents] = useState(0);
  const refresh = useThrottledCallback(() => setRows(snapshot(cache.getAll())), { wait: 250 });

  useEffect(
    () =>
      cache.subscribe(() => {
        setEvents((n) => n + 1);
        refresh();
      }),
    [cache, refresh],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="num mr-auto text-xs text-muted-foreground">
          {formatNumber(rows.length)} queries ·{' '}
          {formatNumber(rows.filter((r) => r.observers > 0).length)} observed ·{' '}
          {formatNumber(events)} cache events since opening
        </p>
        <Button size="sm" variant="outline" onClick={() => void queryClient.invalidateQueries()}>
          <RefreshCwIcon data-icon="inline-start" />
          Invalidate all
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            queryClient.removeQueries({ predicate: (q) => q.getObserversCount() === 0 })
          }
        >
          <Trash2Icon data-icon="inline-start" />
          Remove unobserved
        </Button>
      </div>
      <div className="max-h-[28rem] overflow-auto border-y border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Queries in the cache</caption>
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Query key
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Status
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Observers
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Updated
              </th>
              <th scope="col" className="px-3 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.hash} className="border-t border-border">
                <td className="max-w-md truncate px-3 py-1.5 font-mono text-xs" title={row.key}>
                  {row.key}
                </td>
                <td className="px-3 py-1.5 text-xs whitespace-nowrap">
                  <span
                    className={cn(
                      row.status === 'error' && 'text-destructive',
                      row.fetchStatus === 'fetching' && 'text-primary',
                    )}
                  >
                    {row.fetchStatus === 'fetching' ? 'fetching' : row.status}
                  </span>
                  {row.stale ? <span className="text-muted-foreground"> · stale</span> : null}
                </td>
                <td className="num px-3 py-1.5 text-right text-xs">{row.observers}</td>
                <td className="num px-3 py-1.5 text-xs text-muted-foreground">
                  {row.updatedAt ? new Date(row.updatedAt).toISOString().slice(11, 19) : '—'}
                </td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Refetch ${row.key}`}
                    onClick={() =>
                      void queryClient.refetchQueries({
                        queryKey: JSON.parse(row.key) as unknown[],
                        exact: true,
                      })
                    }
                  >
                    <RefreshCwIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Remove ${row.key}`}
                    onClick={() =>
                      queryClient.removeQueries({
                        queryKey: JSON.parse(row.key) as unknown[],
                        exact: true,
                      })
                    }
                  >
                    <XCircleIcon />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
