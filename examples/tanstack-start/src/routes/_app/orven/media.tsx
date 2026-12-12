import { useRef, useState } from 'react';
import { createFileRoute, isRedirect } from '@tanstack/react-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CopyIcon, FileTextIcon, PencilIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { useOrvenPermissions } from '@/components/orven/use-orven-permissions';
import { formatBytes, formatDate } from '@/lib/format';
import { MEDIA_UPLOAD_LIMITS } from '@/lib/orven';
import type { ConnectedMediaAsset } from '@/lib/orven';
import { orvenMediaQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import {
  deleteOrvenMediaFn,
  updateOrvenMediaFn,
  uploadOrvenMediaFn,
} from '@/server/functions/orven.functions';

export const Route = createFileRoute('/_app/orven/media')({
  loader: ({ context }) =>
    context.queryClient.ensureInfiniteQueryData(orvenMediaQuery(context.workspaceId)),
  staticData: { crumb: 'Media Library' },
  head: () => ({ meta: [{ title: 'Media Library · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: ConnectedMediaPage,
});

function ConnectedMediaPage() {
  const { workspaceId: org } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const permissions = useOrvenPermissions();
  const canWrite = permissions.has('media:write');
  const media = useInfiniteQuery(orvenMediaQuery(org));
  const assets = media.data?.pages.flatMap((page) => page.data) ?? [];
  const fileInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<ConnectedMediaAsset | null>(null);
  const [alt, setAlt] = useState('');
  const [deleting, setDeleting] = useState<ConnectedMediaAsset | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: qk.orven.all(org) });

  /* One file at a time, in order. Type and size are checked here for fast feedback, and again
     on this server and by OrvenCMS. */
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      let uploaded = 0;
      for (const file of files) {
        if (
          !(MEDIA_UPLOAD_LIMITS.contentTypes as readonly string[]).includes(file.type) ||
          file.size > MEDIA_UPLOAD_LIMITS.maxBytes
        ) {
          toast.error(`${file.name} was not uploaded`, {
            description: 'JPEG, PNG, WebP, GIF, AVIF or PDF, up to 10 MB.',
          });
          continue;
        }
        const body = new FormData();
        body.set('file', file);
        const result = await uploadOrvenMediaFn({ data: body });
        if (result.ok) uploaded += 1;
        else toast.error(`${file.name} was not uploaded`, { description: result.message });
      }
      return uploaded;
    },
    onSuccess: async (uploaded) => {
      if (uploaded > 0) toast.success(uploaded === 1 ? 'Uploaded' : `${uploaded} files uploaded`);
      await refresh();
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteOrvenMediaFn({ data: { id } }),
  });
  const saveAlt = useMutation({
    mutationFn: (input: { id: string; alt: string }) => updateOrvenMediaFn({ data: input }),
    onSuccess: async (result) => {
      if (!result.ok) {
        toast.error('Not saved', { description: result.message });
        return;
      }
      setEditing(null);
      toast.success('Alt text saved');
      await refresh();
    },
  });

  return (
    <Page>
      <PageHeader
        title="Media Library"
        description="Files in this OrvenCMS organization. OrvenCMS stores and serves them; this page lists, uploads, describes and deletes them."
        actions={
          canWrite ? (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                accept={MEDIA_UPLOAD_LIMITS.contentTypes.join(',')}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  if (files.length) upload.mutate(files);
                }}
              />
              <Button disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                {upload.isPending ? <Spinner /> : <UploadIcon data-icon="inline-start" />}
                Upload files
              </Button>
            </>
          ) : null
        }
      />

      {media.isError ? (
        <ErrorState error={media.error} onRetry={() => void media.refetch()} />
      ) : assets.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No files yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {assets.map((asset) => (
            <li key={asset.id} className="flex flex-col border border-border">
              {asset.previewUrl ? (
                <img
                  src={asset.previewUrl}
                  alt={asset.alt ?? ''}
                  loading="lazy"
                  className="aspect-[3/2] w-full bg-muted object-cover"
                />
              ) : (
                <div className="flex aspect-[3/2] items-center justify-center bg-muted">
                  <FileTextIcon className="size-8 text-muted-foreground" aria-hidden />
                </div>
              )}
              <div className="flex flex-col gap-0.5 border-t border-border px-2 py-1.5 text-xs">
                <span className="truncate font-medium">{asset.fileName}</span>
                <span className="text-muted-foreground">
                  {formatBytes(asset.sizeBytes)} · {formatDate(asset.createdAt)}
                </span>
                <span className="truncate text-muted-foreground">
                  {asset.alt ? `Alt: ${asset.alt}` : 'No alt text'}
                </span>
              </div>
              <div className="flex justify-end gap-1 border-t border-border px-1 py-1">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Copy URL of ${asset.fileName}`}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(asset.url)
                      .then(() => toast.success('URL copied'))
                  }
                >
                  <CopyIcon />
                </Button>
                {canWrite ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Edit alt text of ${asset.fileName}`}
                      onClick={() => {
                        setAlt(asset.alt ?? '');
                        setEditing(asset);
                      }}
                    >
                      <PencilIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Delete ${asset.fileName}`}
                      onClick={() => setDeleting(asset)}
                    >
                      <Trash2Icon />
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {media.hasNextPage ? (
        <Button
          variant="outline"
          className="self-center"
          disabled={media.isFetchingNextPage}
          onClick={() => void media.fetchNextPage()}
        >
          {media.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (editing) saveAlt.mutate({ id: editing.id, alt });
            }}
          >
            <DialogHeader>
              <DialogTitle>Alt text</DialogTitle>
              <DialogDescription>
                Describe {editing?.fileName} for readers who cannot see it. Leave empty for
                decorative images.
              </DialogDescription>
            </DialogHeader>
            <Input
              value={alt}
              maxLength={300}
              aria-label="Alt text"
              onChange={(event) => setAlt(event.target.value)}
            />
            <DialogFooter>
              <Button type="submit" disabled={saveAlt.isPending}>
                {saveAlt.isPending ? <Spinner /> : null}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.fileName ?? 'this file'}?`}
        description="OrvenCMS refuses to delete files that entries still use."
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!deleting) return;
          let result: Awaited<ReturnType<typeof deleteOrvenMediaFn>>;
          try {
            result = await remove.mutateAsync(deleting.id);
          } catch (error) {
            // A session-ended redirect is handled by the router's mutation cache.
            if (!isRedirect(error)) toast.error('Not deleted', { description: 'Try again.' });
            setDeleting(null);
            return;
          }
          if (result.ok) {
            toast.success('Deleted');
            await refresh();
          } else {
            toast.error('Not deleted', {
              description:
                result.code === 'conflict' ? 'An entry still uses this file.' : result.message,
            });
          }
          setDeleting(null);
        }}
      />
    </Page>
  );
}
