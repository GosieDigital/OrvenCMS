import { useState } from 'react';
import { useDebouncer, useRateLimiter, useThrottler } from '@tanstack/react-pacer';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatNumber } from '@/lib/format';

/**
 * Debounce, throttle and rate-limit the same keystrokes side by side. Each utility exposes
 * its own state (execution and rejection counts) through a selector, so the counters below
 * re-render only when those values change.
 */
export function PacerDemo() {
  const [raw, setRaw] = useState({ value: '', count: 0 });
  const [debounced, setDebounced] = useState('');
  const [throttled, setThrottled] = useState('');
  const [limited, setLimited] = useState('');

  const debouncer = useDebouncer(setDebounced, { wait: 400, key: 'dev-debounce' }, (s) => ({
    executionCount: s.executionCount,
    isPending: s.isPending,
  }));
  const throttler = useThrottler(setThrottled, { wait: 400, key: 'dev-throttle' }, (s) => ({
    executionCount: s.executionCount,
  }));
  const limiter = useRateLimiter(
    setLimited,
    { limit: 5, window: 2000, windowType: 'sliding', key: 'dev-rate-limit' },
    (s) => ({
      executionCount: s.executionCount,
      rejectionCount: s.rejectionCount,
      isExceeded: s.isExceeded,
    }),
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex max-w-md flex-col gap-2">
        <Label htmlFor="pacer-input">Type quickly</Label>
        <Input
          id="pacer-input"
          value={raw.value}
          placeholder="Each keystroke is one call"
          onChange={(event) => {
            const value = event.target.value;
            setRaw((prev) => ({ value, count: prev.count + 1 }));
            debouncer.maybeExecute(value);
            throttler.maybeExecute(value);
            limiter.maybeExecute(value);
          }}
        />
      </div>
      <dl className="grid gap-px border border-border bg-border sm:grid-cols-2 xl:grid-cols-4">
        <Cell title="Every keystroke" detail="No pacing" value={raw.value} runs={raw.count} />
        <Cell
          title="Debounced"
          detail="Runs 400 ms after the last key"
          value={debounced}
          runs={debouncer.state.executionCount}
          note={debouncer.state.isPending ? 'waiting…' : undefined}
        />
        <Cell
          title="Throttled"
          detail="At most once every 400 ms"
          value={throttled}
          runs={throttler.state.executionCount}
        />
        <Cell
          title="Rate limited"
          detail="5 calls per sliding 2 s window"
          value={limited}
          runs={limiter.state.executionCount}
          note={`${formatNumber(limiter.state.rejectionCount)} rejected${limiter.state.isExceeded ? ' · limit reached' : ''}`}
        />
      </dl>
      <p className="max-w-prose text-sm text-muted-foreground">
        In the app: list and media search are debounced, the editor preview is debounced, the
        recovery copy of a draft is throttled, uploads run through an async queue with a concurrency
        of two, and this page’s cache inspector throttles re-renders.
      </p>
    </div>
  );
}

function Cell({
  title,
  detail,
  value,
  runs,
  note,
}: {
  title: string;
  detail: string;
  value: string;
  runs: number;
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-1 bg-background p-4">
      <dt className="text-sm font-medium">{title}</dt>
      <dd className="text-xs text-muted-foreground">{detail}</dd>
      <dd className="num mt-2 text-2xl">{formatNumber(runs)}</dd>
      <dd className="truncate font-mono text-xs" title={value}>
        {value || '—'}
      </dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}
