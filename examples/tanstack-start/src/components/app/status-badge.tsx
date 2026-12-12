import { cn } from '@/lib/utils';
import { CONTENT_STATUS_LABELS } from '@/lib/domain';
import type { ContentStatus } from '@/lib/domain';

/**
 * Status is carried by a shape and a word, never colour alone: a filled square for live work,
 * an outline for work in progress, a struck square for archived.
 */
const MARK: Record<ContentStatus, string> = {
  published: 'bg-success border-success',
  scheduled:
    'border-foreground [background:linear-gradient(135deg,var(--foreground)_50%,transparent_50%)]',
  in_review: 'bg-transparent border-warning',
  draft: 'bg-transparent border-muted-foreground',
  archived: 'bg-muted border-muted-foreground/60',
};

export function StatusBadge({ status, className }: { status: ContentStatus; className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 text-xs whitespace-nowrap', className)}
      data-status={status}
    >
      <span aria-hidden className={cn('inline-block size-2 border', MARK[status])} />
      {CONTENT_STATUS_LABELS[status]}
    </span>
  );
}
