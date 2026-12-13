import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { ImageIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/app/route-states';
import { useWorkspaceId } from '@/hooks/use-workspace';
import { mediaListQuery } from '@/lib/queries';
import type { MediaItem } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Featured-image field: shows the current image and opens a searchable image library. */
export function MediaPicker({
  value,
  current,
  onChange,
}: {
  value: string | null;
  current: MediaItem | null;
  onChange: (id: string | null, item: MediaItem | null) => void;
}) {
  const ws = useWorkspaceId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [debouncedQ] = useDebouncedValue(q, { wait: 200 });
  const media = useQuery({
    ...mediaListQuery(ws, { q: debouncedQ.trim() || undefined, kind: 'image' }),
    enabled: open,
  });

  return (
    <div className="flex flex-col gap-2">
      {value && current ? (
        <div className="relative border border-border">
          <img src={current.url} alt={current.alt} className="aspect-[3/2] w-full object-cover" />
          <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1 text-xs">
            <span className="truncate">{current.title}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Remove featured image"
              onClick={() => onChange(null, null)}
            >
              <XIcon />
            </Button>
          </div>
        </div>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        <ImageIcon data-icon="inline-start" />
        {value ? 'Change image' : 'Choose image'}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Choose a featured image</DialogTitle>
            <DialogDescription>Images from this workspace’s media library.</DialogDescription>
          </DialogHeader>
          <Input
            value={q}
            placeholder="Search images…"
            aria-label="Search images"
            onChange={(event) => setQ(event.target.value)}
          />
          <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
            {media.isPending
              ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[3/2]" />)
              : null}
            {media.isError ? (
              <div className="col-span-full">
                <ErrorState error={media.error} onRetry={() => void media.refetch()} />
              </div>
            ) : null}
            {media.data?.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChange(item.id, item);
                  setOpen(false);
                }}
                className={cn(
                  'flex flex-col border border-border text-left hover:border-foreground focus-visible:outline-2',
                  item.id === value && 'border-primary ring-1 ring-primary',
                )}
              >
                <img
                  src={item.url}
                  alt=""
                  loading="lazy"
                  className="aspect-[3/2] w-full object-cover"
                />
                <span className="truncate px-2 py-1 text-xs">{item.title}</span>
              </button>
            ))}
            {media.data && media.data.length === 0 ? (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                No images match. Upload one in the Media Library.
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
