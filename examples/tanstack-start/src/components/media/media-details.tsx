import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { CheckIcon, CopyIcon, ExternalLinkIcon, FileTextIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { deleteMediaFn, updateMediaFn } from '@/server/functions/media.functions';
import { formatBytes, formatDateTime } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { MediaItem } from '@/lib/types';

export function MediaDetails({
  item,
  workspaceId,
  onClose,
}: {
  item: MediaItem | null;
  workspaceId: string;
  onClose: () => void;
}) {
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {item ? (
          <Details key={item.id} item={item} workspaceId={workspaceId} onClose={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Details({
  item,
  workspaceId,
  onClose,
}: {
  item: MediaItem;
  workspaceId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const update = useServerFn(updateMediaFn);
  const remove = useServerFn(deleteMediaFn);
  const [title, setTitle] = useState(item.title);
  const [alt, setAlt] = useState(item.alt);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const dirty = title !== item.title || alt !== item.alt;
  const titleError = title.trim().length === 0 ? 'Give the file a title.' : null;

  const save = useMutation({
    mutationFn: async () => {
      const result = await update({ data: { id: item.id, title, alt } });
      if (!result.ok) throw new Error(result.message);
    },
    onSuccess: () => {
      toast.success('File details saved');
      return queryClient.invalidateQueries({ queryKey: qk.media.all(workspaceId) });
    },
    onError: (error) => toast.error('Not saved', { description: error.message }),
  });

  const absoluteUrl =
    typeof window === 'undefined' ? item.url : new URL(item.url, window.location.origin).toString();

  return (
    <>
      <SheetHeader>
        <SheetTitle className="pr-8 break-words">{item.title}</SheetTitle>
        <SheetDescription className="font-mono text-xs break-all">{item.filename}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-5 px-4 pb-6">
        <div className="border border-border bg-muted/40">
          {item.kind === 'image' ? (
            <img src={item.url} alt={item.alt} className="max-h-72 w-full object-contain" />
          ) : (
            <div className="grid h-40 place-items-center text-muted-foreground">
              <FileTextIcon className="size-10" aria-hidden />
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await navigator.clipboard.writeText(absoluteUrl);
              setCopied(true);
              toast.success('URL copied');
              window.setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? (
              <CheckIcon data-icon="inline-start" />
            ) : (
              <CopyIcon data-icon="inline-start" />
            )}
            Copy URL
          </Button>
          <Button
            variant="ghost"
            size="sm"
            render={<a href={item.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon data-icon="inline-start" />
            Open original
          </Button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Type</dt>
          <dd className="font-mono text-xs leading-5">{item.mimeType}</dd>
          <dt className="text-muted-foreground">Size</dt>
          <dd className="num">{formatBytes(item.sizeBytes)}</dd>
          {item.width && item.height ? (
            <>
              <dt className="text-muted-foreground">Dimensions</dt>
              <dd className="num">
                {item.width} × {item.height}
              </dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Uploaded</dt>
          <dd className="num">{formatDateTime(item.createdAt)}</dd>
          <dt className="text-muted-foreground">By</dt>
          <dd>{item.uploadedByName ?? 'Unknown'}</dd>
          <dt className="text-muted-foreground">Used by</dt>
          <dd>
            {item.usageCount === 0
              ? 'No entries'
              : `${item.usageCount} ${item.usageCount === 1 ? 'entry' : 'entries'} (featured image)`}
          </dd>
        </dl>
        <form
          className="flex flex-col gap-4 border-t border-border pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!titleError) save.mutate();
          }}
        >
          <Field data-invalid={titleError ? true : undefined}>
            <FieldLabel htmlFor="media-title">Title</FieldLabel>
            <Input
              id="media-title"
              value={title}
              aria-invalid={titleError ? true : undefined}
              onChange={(e) => setTitle(e.target.value)}
            />
            <FieldError errors={titleError ? [{ message: titleError }] : []} />
          </Field>
          {item.kind === 'image' ? (
            <Field>
              <FieldLabel htmlFor="media-alt">Alt text</FieldLabel>
              <Textarea
                id="media-alt"
                rows={3}
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
                placeholder="Describe the image for people who cannot see it."
              />
            </Field>
          ) : null}
          <div className="flex justify-between gap-2">
            <Button type="button" variant="destructive" size="sm" onClick={() => setConfirm(true)}>
              <Trash2Icon data-icon="inline-start" />
              Delete
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!dirty || save.isPending || Boolean(titleError)}
            >
              {save.isPending ? <Spinner data-icon="inline-start" /> : null}
              Save details
            </Button>
          </div>
        </form>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this file?"
        description={
          item.usageCount > 0
            ? `${item.usageCount} ${item.usageCount === 1 ? 'entry uses' : 'entries use'} it as the featured image; they will have none. The file is removed from storage permanently.`
            : 'The file is removed from storage permanently. Links to it stop working.'
        }
        confirmLabel="Delete file"
        onConfirm={async () => {
          const result = await remove({ data: { id: item.id } });
          if (!result.ok) {
            toast.error('Not deleted', { description: result.message });
            return;
          }
          toast.success(`Deleted ${item.filename}`);
          await queryClient.invalidateQueries({ queryKey: qk.all(workspaceId) });
          onClose();
        }}
      />
    </>
  );
}
