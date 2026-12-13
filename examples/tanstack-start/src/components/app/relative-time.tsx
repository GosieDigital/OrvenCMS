import { useEffect, useState } from 'react';
import { formatDateTime, formatRelative } from '@/lib/format';

/**
 * "3 hours ago" depends on the reader's clock, so the server renders the absolute UTC time and
 * the browser swaps in the relative label after hydration.
 */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const [label, setLabel] = useState(() => formatDateTime(iso));
  useEffect(() => {
    setLabel(formatRelative(iso));
    const timer = window.setInterval(() => setLabel(formatRelative(iso)), 60_000);
    return () => window.clearInterval(timer);
  }, [iso]);
  return (
    <time dateTime={iso} title={formatDateTime(iso)} className={className}>
      {label}
    </time>
  );
}
