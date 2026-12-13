import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ImageIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/app/route-states';
import { useWorkspaceId } from '@/hooks/use-workspace';
import { orvenMediaQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Cover image for a blog post: an image from the organization's OrvenCMS media library. The
 * media API has no type filter or search, so the dialog pages through assets and shows images.
 */
export function CoverImagePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const org = useWorkspaceId();
  const [open, setOpen] = useState(false);
  const media = useInfiniteQuery({ ...orvenMediaQuery(org), enabled: open || value !== null });
  const images = (media.data?.pages.flatMap((page) => page.data) ?? []).filter((asset) =>
    asset.contentType.startsWith('image/'),
  );
  const current = value ? images.find((asset) => asset.id === value) : undefined;

  return (
    <div className="flex flex-col gap-2">
      {value ? (
        <div className="relative border border-border">
          {current ? (
            <img
              src={current.previewUrl ?? current.url}
              alt={current.alt ?? ''}
              className="aspect-[3/2] w-full object-cover"
            />
          ) : (
            <p className="px-2 py-6 text-center font-mono text-xs text-muted-foreground">{value}</p>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1 text-xs">
            <span className="truncate">{current?.fileName ?? 'Image'}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Remove cover image"
              onClick={() => onChange(null)}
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
            <DialogTitle>Choose a cover image</DialogTitle>
            <DialogDescription>
              Images in this organization’s OrvenCMS media library.
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
            {media.isPending
              ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[3/2]" />)
              : null}
            {media.isError ? (
              <div className="col-span-full">
                <ErrorState error={media.error} onRetry={() => void media.refetch()} />
              </div>
            ) : null}
            {images.map((asset) => (
              <button
                key={asset.id}
                type="button"
                onClick={() => {
                  onChange(asset.id);
                  setOpen(false);
                }}
                className={cn(
                  'flex flex-col border border-border text-left hover:border-foreground focus-visible:outline-2',
                  asset.id === value && 'border-primary ring-1 ring-primary',
                )}
              >
                <img
                  src={asset.previewUrl ?? asset.url}
                  alt=""
                  loading="lazy"
                  className="aspect-[3/2] w-full object-cover"
                />
                <span className="truncate px-2 py-1 text-xs">{asset.fileName}</span>
              </button>
            ))}
            {media.isSuccess && images.length === 0 && !media.hasNextPage ? (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                No images yet. Upload one in the Media Library.
              </p>
            ) : null}
          </div>
          {media.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-center"
              disabled={media.isFetchingNextPage}
              onClick={() => void media.fetchNextPage()}
            >
              {media.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
