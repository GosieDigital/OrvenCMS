import { useEffect, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebouncer } from '@tanstack/react-pacer';
import { useHotkey } from '@tanstack/react-hotkeys';
import { z } from 'zod';
import {
  AlertCircleIcon,
  CheckIcon,
  FileTextIcon,
  ImageIcon,
  LayoutGridIcon,
  ListIcon,
  SearchIcon,
  UploadIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { SimpleSelect } from '@/components/app/simple-select';
import { MediaDetails } from '@/components/media/media-details';
import { useUploadQueue } from '@/components/media/use-upload-queue';
import { appHotkeys } from '@/integrations/hotkeys';
import { ACCEPTED_MEDIA_TYPES, MEDIA_KINDS } from '@/lib/domain';
import { formatBytes, formatDate, formatNumber } from '@/lib/format';
import { mediaListQuery } from '@/lib/queries';
import { searchTerms } from '@/lib/search-terms';
import type { MediaItem } from '@/lib/types';
import { cn } from '@/lib/utils';

const searchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  kind: z.enum(MEDIA_KINDS).optional().catch(undefined),
  view: z.enum(['grid', 'list']).optional().catch(undefined),
  file: z.string().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/media')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ q: search.q, kind: search.kind }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(mediaListQuery(context.workspaceId, deps)),
  staticData: { crumb: 'Media Library' },
  head: () => ({ meta: [{ title: 'Media Library · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: MediaPage,
});

function MediaPage() {
  const { workspaceId } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const view = search.view ?? 'grid';
  const filters = { q: search.q, kind: search.kind };
  const media = useQuery({
    ...mediaListQuery(workspaceId, filters),
    placeholderData: keepPreviousData,
  });
  const uploads = useUploadQueue(workspaceId);
  const fileInput = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const [text, setText] = useState(search.q ?? '');
  const debouncer = useDebouncer(
    (value: string) =>
      navigate({
        search: (prev) => ({ ...prev, q: value.trim() || undefined }),
        replace: true,
        resetScroll: false,
      }),
    { wait: 250, key: 'media-search' },
    (state) => ({ isPending: state.isPending }),
  );
  useEffect(() => {
    if (!debouncer.state.isPending) setText(search.q ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.q]);
  useHotkey(appHotkeys['list.search'], () => searchRef.current?.focus());

  const items = media.data ?? [];
  const selected = items.find((item) => item.id === search.file) ?? null;
  const terms = searchTerms(search.q);
  const openItem = (item: MediaItem | null) =>
    navigate({ search: (prev) => ({ ...prev, file: item?.id }), resetScroll: false });

  return (
    <Page>
      <PageHeader
        title="Media Library"
        description="Images and documents stored by the local disk adapter. Files are served from /uploads with a sandboxing content policy."
        actions={
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept={ACCEPTED_MEDIA_TYPES.join(',')}
              onChange={(event) => {
                if (event.target.files?.length) uploads.enqueue(event.target.files);
                event.target.value = '';
              }}
            />
            <Button onClick={() => fileInput.current?.click()}>
              <UploadIcon data-icon="inline-start" />
              Upload files
            </Button>
          </>
        }
      />

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files.length) uploads.enqueue(event.dataTransfer.files);
        }}
        className={cn(
          'flex flex-col items-center gap-1 border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground transition-colors',
          dragging && 'border-primary bg-primary/5 text-foreground',
        )}
      >
        <UploadIcon className="size-5" aria-hidden />
        <p>
          Drop files here, or{' '}
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={() => fileInput.current?.click()}
          >
            choose files
          </button>
          . PNG, JPEG, GIF, WebP, SVG or PDF, up to 8 MB each.
        </p>
      </div>

      {uploads.jobs.length > 0 ? (
        <section aria-label="Uploads" className="flex flex-col gap-1 border-y border-border py-2">
          <div className="flex items-center justify-between text-sm">
            <p className="font-medium">{uploads.busy ? 'Uploading…' : 'Uploads finished'}</p>
            {!uploads.busy ? (
              <Button variant="ghost" size="xs" onClick={uploads.clearFinished}>
                Clear list
              </Button>
            ) : null}
          </div>
          <ul className="flex flex-col gap-1 text-sm" aria-live="polite">
            {uploads.jobs.map((job) => (
              <li key={job.id} className="flex items-center gap-2">
                {job.state === 'uploading' ? (
                  <Spinner className="size-3.5" />
                ) : job.state === 'done' ? (
                  <CheckIcon className="size-3.5 text-success" aria-hidden />
                ) : job.state === 'error' ? (
                  <AlertCircleIcon className="size-3.5 text-destructive" aria-hidden />
                ) : (
                  <span className="size-3.5 border border-muted-foreground" aria-hidden />
                )}
                <span className="truncate">{job.file.name}</span>
                <span className="num text-xs text-muted-foreground">
                  {formatBytes(job.file.size)}
                </span>
                <span
                  className={cn(
                    'text-xs',
                    job.state === 'error' ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {job.state === 'error'
                    ? job.error
                    : job.state === 'done'
                      ? 'Uploaded'
                      : job.state === 'uploading'
                        ? 'Uploading'
                        : 'Queued'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full max-w-sm">
          <InputGroupAddon>
            {debouncer.state.isPending ? (
              <Spinner aria-label="Searching" />
            ) : (
              <SearchIcon aria-hidden />
            )}
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            type="search"
            aria-label="Search files"
            placeholder="Search titles, file names, alt text…"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              debouncer.maybeExecute(event.target.value);
            }}
          />
          <InputGroupAddon align="inline-end">
            <AppHotkeyKbd id="list.search" />
          </InputGroupAddon>
        </InputGroup>
        <SimpleSelect
          size="sm"
          className="w-36"
          ariaLabel="File type"
          value={search.kind ?? ''}
          options={[
            { value: '', label: 'All types' },
            { value: 'image', label: 'Images' },
            { value: 'document', label: 'Documents' },
          ]}
          onChange={(kind) =>
            navigate({
              search: (prev) => ({
                ...prev,
                kind: kind === 'image' || kind === 'document' ? kind : undefined,
              }),
              resetScroll: false,
            })
          }
        />
        <p className="text-sm text-muted-foreground" aria-live="polite">
          <span className="num">{formatNumber(items.length)}</span>{' '}
          {items.length === 1 ? 'file' : 'files'}
        </p>
        <ToggleGroup
          className="ml-auto"
          size="sm"
          aria-label="Layout"
          value={[view]}
          onValueChange={(next) => {
            const [first] = next;
            if (first === 'grid' || first === 'list')
              void navigate({
                search: (prev) => ({ ...prev, view: first === 'grid' ? undefined : first }),
                resetScroll: false,
              });
          }}
        >
          <ToggleGroupItem value="grid" aria-label="Grid view">
            <LayoutGridIcon />
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label="List view">
            <ListIcon />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {media.isError && !media.data ? (
        <ErrorState error={media.error} onRetry={() => void media.refetch()} />
      ) : media.isPending ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="aspect-[3/2]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border border-dashed border-border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImageIcon />
            </EmptyMedia>
            <EmptyTitle>{search.q || search.kind ? 'No files match' : 'No files yet'}</EmptyTitle>
            <EmptyDescription>
              {search.q || search.kind
                ? 'Try another search or file type.'
                : 'Upload images and documents to use them in entries.'}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {search.q || search.kind ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText('');
                  void navigate({ search: { view: search.view } });
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                Upload files
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : view === 'grid' ? (
        <ul
          className={cn(
            'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
            media.isPlaceholderData && 'opacity-70',
          )}
        >
          {items.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => void openItem(item)}
                className="group flex w-full flex-col text-left"
              >
                <span className="block border border-border bg-muted/40 group-hover:border-foreground">
                  {item.kind === 'image' ? (
                    <img
                      src={item.url}
                      alt=""
                      // The first row is above the fold: load it eagerly, the rest lazily.
                      loading={index < 5 ? 'eager' : 'lazy'}
                      fetchPriority={index === 0 ? 'high' : 'auto'}
                      className="aspect-[3/2] w-full object-cover"
                    />
                  ) : (
                    <span className="grid aspect-[3/2] place-items-center text-muted-foreground">
                      <FileTextIcon className="size-8" aria-hidden />
                    </span>
                  )}
                </span>
                <span className="mt-1.5 truncate text-sm font-medium group-hover:underline">
                  <HighlightMatches text={item.title} terms={terms} />
                </span>
                <span className="num truncate text-xs text-muted-foreground">
                  {item.kind === 'image' && item.width ? `${item.width}×${item.height} · ` : ''}
                  {formatBytes(item.sizeBytes)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <table className={cn('w-full text-sm', media.isPlaceholderData && 'opacity-70')}>
          <thead>
            <tr className="border-b border-foreground/80 text-left text-xs text-muted-foreground">
              <th className="py-2 pr-2 font-medium">File</th>
              <th className="px-2 font-medium">Type</th>
              <th className="px-2 text-right font-medium">Size</th>
              <th className="px-2 font-medium">Uploaded</th>
              <th className="px-2 text-right font-medium">Used by</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-border hover:bg-muted/50">
                <td className="py-1.5 pr-2">
                  <button
                    type="button"
                    onClick={() => void openItem(item)}
                    className="flex items-center gap-3 text-left"
                  >
                    {item.kind === 'image' ? (
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        className="size-10 border border-border object-cover"
                      />
                    ) : (
                      <span className="grid size-10 place-items-center border border-border text-muted-foreground">
                        <FileTextIcon className="size-4" aria-hidden />
                      </span>
                    )}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium hover:underline">
                        <HighlightMatches text={item.title} terms={terms} />
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {item.filename}
                      </span>
                    </span>
                  </button>
                </td>
                <td className="px-2 font-mono text-xs">{item.mimeType}</td>
                <td className="num px-2 text-right">{formatBytes(item.sizeBytes)}</td>
                <td className="num px-2">{formatDate(item.createdAt)}</td>
                <td className="num px-2 text-right">{item.usageCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <MediaDetails item={selected} workspaceId={workspaceId} onClose={() => void openItem(null)} />
    </Page>
  );
}
