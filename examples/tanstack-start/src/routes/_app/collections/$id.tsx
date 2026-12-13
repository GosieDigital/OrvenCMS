import { useState } from 'react';
import { Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useDebouncedValue } from '@tanstack/react-pacer';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  GripVerticalIcon,
  ListPlusIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { NameSlugDialog } from '@/components/app/name-slug-dialog';
import { Page, PageHeader } from '@/components/app/page-header';
import { RelativeTime } from '@/components/app/relative-time';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { StatusBadge } from '@/components/app/status-badge';
import { CONTENT_TYPE_LABELS } from '@/lib/domain';
import { formatNumber } from '@/lib/format';
import { collectionQuery, contentListQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { searchTerms } from '@/lib/search-terms';
import type { CollectionDetail, CollectionEntry, ContentListRow } from '@/lib/types';
import { cn } from '@/lib/utils';
import {
  deleteCollectionFn,
  saveCollectionFn,
  setCollectionEntriesFn,
} from '@/server/functions/workspace.functions';

export const Route = createFileRoute('/_app/collections/$id')({
  loader: async ({ context, params }) => {
    const collection = await context.queryClient.ensureQueryData(
      collectionQuery(context.workspaceId, params.id),
    );
    if (!collection) throw notFound();
    return { crumb: collection.name };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.crumb ?? 'Collection'} · OrvenCMS` }],
  }),
  pendingComponent: PageSkeleton,
  component: CollectionPage,
});

function CollectionPage() {
  const { workspaceId } = Route.useRouteContext();
  const { id } = Route.useParams();
  const query = useQuery(collectionQuery(workspaceId, id));
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return <PageSkeleton />;
  return <CollectionView collection={query.data} workspaceId={workspaceId} />;
}

function CollectionView({
  collection,
  workspaceId,
}: {
  collection: CollectionDetail;
  workspaceId: string;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const save = useServerFn(saveCollectionFn);
  const remove = useServerFn(deleteCollectionFn);
  const setEntries = useServerFn(setCollectionEntriesFn);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const detailKey = qk.collections.detail(workspaceId, collection.id);

  /**
   * Every change to the entry list is saved at once. The cache is updated optimistically so
   * reordering feels instant, and rolled back if the server refuses.
   */
  const entriesMutation = useMutation({
    mutationFn: async (next: CollectionEntry[]) => {
      const result = await setEntries({
        data: { id: collection.id, entryIds: next.map((e) => e.id) },
      });
      if (!result.ok) throw new Error(result.message);
    },
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: detailKey });
      const previous = queryClient.getQueryData<CollectionDetail | null>(detailKey);
      queryClient.setQueryData<CollectionDetail | null>(detailKey, (old) =>
        old
          ? {
              ...old,
              entries: next.map((entry, position) => ({ ...entry, position })),
              entryCount: next.length,
              publishedCount: next.filter((e) => e.status === 'published').length,
            }
          : old,
      );
      return { previous };
    },
    onError: (error, _next, context) => {
      queryClient.setQueryData(detailKey, context?.previous);
      toast.error('Not saved', { description: error.message });
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: detailKey }),
        queryClient.invalidateQueries({ queryKey: qk.collections.all(workspaceId), exact: true }),
        queryClient.invalidateQueries({
          queryKey: qk.content.all(workspaceId),
          refetchType: 'none',
        }),
      ]),
  });

  const entries = collection.entries;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= entries.length || from === to) return;
    const next = [...entries];
    const [item] = next.splice(from, 1);
    if (!item) return;
    next.splice(to, 0, item);
    entriesMutation.mutate(next);
  };

  return (
    <Page>
      <PageHeader
        title={collection.name}
        description={collection.description || 'No description.'}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing(true)}>
              <PencilIcon data-icon="inline-start" />
              Edit details
            </Button>
            <Button variant="outline" onClick={() => setDeleting(true)}>
              <Trash2Icon data-icon="inline-start" />
              Delete
            </Button>
            <Button onClick={() => setAdding(true)}>
              <ListPlusIcon data-icon="inline-start" />
              Add entries
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm text-muted-foreground">
        <span className="font-mono text-xs">/{collection.slug}</span>
        <span>
          <span className="num text-foreground">{formatNumber(collection.entryCount)}</span> entries
          · <span className="num text-foreground">{formatNumber(collection.publishedCount)}</span>{' '}
          published
        </span>
        <span>
          Updated <RelativeTime iso={collection.updatedAt} />
        </span>
        <span aria-live="polite" className="ml-auto flex items-center gap-1.5 text-xs">
          {entriesMutation.isPending ? (
            <>
              <Spinner className="size-3" /> Saving order…
            </>
          ) : null}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="flex flex-col items-start gap-3 border border-dashed border-border p-8">
          <p className="font-medium">This collection is empty</p>
          <p className="text-sm text-muted-foreground">
            Add entries, then drag them into the order readers see.
          </p>
          <Button onClick={() => setAdding(true)}>
            <PlusIcon data-icon="inline-start" />
            Add entries
          </Button>
        </div>
      ) : (
        <ol
          className="border-y border-border"
          aria-label={`Entries in ${collection.name}, in order`}
        >
          {entries.map((entry, index) => (
            <li
              key={entry.id}
              draggable
              onDragStart={(event) => {
                setDragIndex(index);
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(event) => {
                if (dragIndex !== null) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragIndex !== null) move(dragIndex, index);
                setDragIndex(null);
              }}
              onDragEnd={() => setDragIndex(null)}
              className={cn(
                'group flex items-center gap-3 border-b border-border px-2 py-2 last:border-b-0',
                dragIndex === index && 'opacity-40',
              )}
            >
              <GripVerticalIcon
                className="size-4 shrink-0 cursor-grab text-muted-foreground"
                aria-hidden
              />
              <span className="num w-8 shrink-0 text-right text-sm text-muted-foreground">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  to="/content/$id"
                  params={{ id: entry.id }}
                  className="block truncate font-medium hover:underline"
                >
                  {entry.title}
                </Link>
                <p className="text-xs text-muted-foreground">
                  {CONTENT_TYPE_LABELS[entry.type]} · updated <RelativeTime iso={entry.updatedAt} />
                </p>
              </div>
              <StatusBadge status={entry.status} className="hidden sm:inline-flex" />
              <div className="flex shrink-0 items-center">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${entry.title} up`}
                  disabled={index === 0 || entriesMutation.isPending}
                  onClick={() => move(index, index - 1)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${entry.title} down`}
                  disabled={index === entries.length - 1 || entriesMutation.isPending}
                  onClick={() => move(index, index + 1)}
                >
                  <ArrowDownIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${entry.title} from the collection`}
                  disabled={entriesMutation.isPending}
                  onClick={() => {
                    entriesMutation.mutate(entries.filter((e) => e.id !== entry.id));
                    toast.success(`Removed ${entry.title}`);
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}

      <AddEntriesDialog
        open={adding}
        onOpenChange={setAdding}
        workspaceId={workspaceId}
        existing={entries}
        onAdd={(rows) => {
          const additions: CollectionEntry[] = rows.map((row, i) => ({
            id: row.id,
            title: row.title,
            status: row.status,
            type: row.type,
            updatedAt: row.updatedAt,
            position: entries.length + i,
          }));
          entriesMutation.mutate([...entries, ...additions]);
          toast.success(`Added ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`);
        }}
      />
      <NameSlugDialog
        open={editing}
        onOpenChange={setEditing}
        noun="collection"
        descriptionMax={500}
        initial={collection}
        onSave={(values) => save({ data: values })}
        onSaved={async () => {
          // Refetch the collection, then re-run the loader so the breadcrumb and title follow.
          await queryClient.invalidateQueries({ queryKey: qk.collections.all(workspaceId) });
          await router.invalidate();
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${collection.name}”?`}
        description="The entries stay; only the collection and its order are removed. This can't be undone."
        confirmLabel="Delete collection"
        onConfirm={async () => {
          const result = await remove({ data: { id: collection.id } });
          if (!result.ok) {
            toast.error('Not deleted', { description: result.message });
            return;
          }
          toast.success(`Deleted ${collection.name}`);
          await navigate({ to: '/collections' });
          queryClient.removeQueries({ queryKey: detailKey });
          await queryClient.invalidateQueries({ queryKey: qk.collections.all(workspaceId) });
        }}
      />
    </Page>
  );
}

function AddEntriesDialog({
  open,
  onOpenChange,
  workspaceId,
  existing,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  existing: CollectionEntry[];
  onAdd: (rows: ContentListRow[]) => void;
}) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<Map<string, ContentListRow>>(new Map());
  // Pacer debounces the query text so the server sees one search per pause, not per key.
  const [q] = useDebouncedValue(text, { wait: 250 });
  const results = useQuery({
    ...contentListQuery(workspaceId, {
      q: q || undefined,
      size: 25,
      sort: 'updatedAt',
      dir: 'desc',
    }),
    enabled: open,
  });
  const inCollection = new Set(existing.map((e) => e.id));
  const terms = searchTerms(q);

  const close = (next: boolean) => {
    if (!next) {
      setSelected(new Map());
      setText('');
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add entries</DialogTitle>
          <DialogDescription>
            Selected entries are added to the end, in the order you pick them.
          </DialogDescription>
        </DialogHeader>
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            autoFocus
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Search titles, authors and slugs"
            aria-label="Search entries"
          />
          {results.isFetching ? (
            <InputGroupAddon align="inline-end">
              <Spinner />
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <div className="h-80 overflow-y-auto border-y border-border">
          {results.isPending ? (
            <div className="flex flex-col gap-2 p-2">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : results.isError ? (
            <div className="p-3">
              <ErrorState error={results.error} onRetry={() => void results.refetch()} />
            </div>
          ) : results.data.rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No entries match “{q}”.</p>
          ) : (
            <ul>
              {results.data.rows.map((row) => {
                const already = inCollection.has(row.id);
                const isSelected = selected.has(row.id);
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      disabled={already}
                      aria-pressed={isSelected}
                      onClick={() =>
                        setSelected((prev) => {
                          const next = new Map(prev);
                          if (next.has(row.id)) next.delete(row.id);
                          else next.set(row.id, row);
                          return next;
                        })
                      }
                      className={cn(
                        'flex w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50',
                        isSelected && 'bg-primary/5',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center border border-input',
                          (isSelected || already) &&
                            'border-primary bg-primary text-primary-foreground',
                        )}
                        aria-hidden
                      >
                        {isSelected || already ? <CheckIcon className="size-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          <HighlightMatches text={row.title} terms={terms} />
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {already ? 'Already in this collection · ' : ''}
                          {row.authorName} · {CONTENT_TYPE_LABELS[row.type]}
                        </span>
                      </span>
                      <StatusBadge status={row.status} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="items-center">
          <span className="num mr-auto text-xs text-muted-foreground">
            {selected.size} selected
          </span>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            disabled={selected.size === 0}
            onClick={() => {
              onAdd([...selected.values()]);
              close(false);
            }}
          >
            Add {selected.size > 0 ? selected.size : ''} {selected.size === 1 ? 'entry' : 'entries'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
