import { formatShortDate } from '@/lib/format';

/**
 * Entries published per week, as plain bars. One series, one colour (ink), labelled axis ends,
 * the exact value on every bar for screen readers via the table fallback.
 */
export function WeeklyBars({ data }: { data: { weekStart: string; count: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  const total = data.reduce((sum, d) => sum + d.count, 0);
  return (
    <figure className="flex flex-col gap-2">
      <div className="flex h-40 items-end gap-1.5" aria-hidden>
        {data.map((d) => (
          <div key={d.weekStart} className="group flex h-full flex-1 flex-col justify-end">
            <span className="num mb-1 text-center text-[10px] text-muted-foreground opacity-0 group-hover:opacity-100">
              {d.count}
            </span>
            <div
              className="w-full bg-foreground/80 transition-[height] group-hover:bg-foreground"
              style={{ height: `${(d.count / max) * 100}%`, minHeight: d.count > 0 ? 2 : 0 }}
            />
          </div>
        ))}
      </div>
      <div
        className="flex justify-between border-t border-border pt-1 text-xs text-muted-foreground"
        aria-hidden
      >
        <span className="num">{data[0] ? formatShortDate(data[0].weekStart) : ''}</span>
        <span className="num">
          {data.at(-1) ? `week of ${formatShortDate(data.at(-1)?.weekStart ?? '')}` : ''}
        </span>
      </div>
      <figcaption className="sr-only">
        {total} entries published over {data.length} weeks.
      </figcaption>
      <table className="sr-only">
        <thead>
          <tr>
            <th>Week starting</th>
            <th>Entries published</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.weekStart}>
              <td>{d.weekStart}</td>
              <td>{d.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
