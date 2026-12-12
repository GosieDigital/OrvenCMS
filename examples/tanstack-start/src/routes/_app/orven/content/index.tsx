import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, createFileRoute, isRedirect } from '@tanstack/react-router';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useDebouncer } from '@tanstack/react-pacer';
import { useHotkey } from '@tanstack/react-hotkeys';
import { z } from 'zod';
import { FilePlusIcon, SearchIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { toast } from '@/components/ui/toast';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { SimpleSelect } from '@/components/app/simple-select';
import { EntriesTable } from '@/components/orven/entries-table';
import type { EntryAction } from '@/components/orven/entries-table';
import { useOrvenPermissions } from '@/components/orven/use-orven-permissions';
import { appHotkeys } from '@/integrations/hotkeys';
import { ORVEN_STATUSES, ORVEN_STATUS_LABELS } from '@/lib/orven';
import type { ConnectedContentType, ContentEntrySummaryDto } from '@/lib/orven';
import { orvenContentTypesQuery, orvenEntriesQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { searchTerms } from '@/lib/search-terms';
import { changeOrvenEntryFn } from '@/server/functions/orven.functions';

const searchSchema = z.object({
  type: z.string().max(64).optional().catch(undefined),
  status: z.enum(ORVEN_STATUSES).optional().catch(undefined),
  q: z.string().trim().max(200).optional().catch(undefined),
});

/** The editable type first, then the first collection type. */
function pickType(types: ConnectedContentType[], requested: string | undefined) {
  return (
    types.find((t) => t.name === requested) ??
    types.find((t) => t.editable) ??
    types.find((t) => t.kind === 'collection') ??
    types[0]
  );
}

export const Route = createFileRoute('/_app/orven/content/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ type: search.type, status: search.status }),
  loader: async ({ context, deps }) => {
    const types = await context.queryClient.ensureQueryData(
      orvenContentTypesQuery(context.workspaceId),
    );
    const type = pickType(types, deps.type);
    if (type) {
      await context.queryClient.ensureInfiniteQueryData(
        orvenEntriesQuery(context.workspaceId, { contentType: type.name, status: deps.status }),
      );
    }
  },
  head: () => ({ meta: [{ title: 'Content · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: ConnectedContentPage,
});

const ACTION_LABEL: Record<EntryAction, string> = {
  publish: 'Published',
  unpublish: 'Unpublished',
  delete: 'Deleted',
};

function ConnectedContentPage() {
  const { workspaceId: org } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const permissions = useOrvenPermissions();
  const { data: types } = useSuspenseQuery(orvenContentTypesQuery(org));
  const type = pickType(types, search.type);
  const entries = useInfiniteQuery({
    ...orvenEntriesQuery(org, { contentType: type?.name ?? '', status: search.status }),
    enabled: type !== undefined,
  });

  /* Title filter: Pacer debounces typing into the URL. It filters the rows already loaded,
     because the OrvenCMS entries API has no text search. */
  const searchRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(search.q ?? '');
  const debouncer = useDebouncer(
    (value: string) =>
      navigate({
        search: (prev) => ({ ...prev, q: value.trim() || undefined }),
        replace: true,
        resetScroll: false,
      }),
    { wait: 250, key: 'orven-content-filter' },
    (state) => ({ isPending: state.isPending }),
  );
  useEffect(() => {
    if (!debouncer.state.isPending) setText(search.q ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.q]);
  useHotkey(appHotkeys['list.search'], () => searchRef.current?.focus());

  const terms = searchTerms(search.q);
  const loaded = entries.data?.pages.flatMap((page) => page.data) ?? [];
  const rows =
    terms.length === 0
      ? loaded
      : loaded.filter((entry) => {
          const haystack = `${entry.title} ${entry.slug ?? ''}`.toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });

  const [pendingDelete, setPendingDelete] = useState<ContentEntrySummaryDto | null>(null);
  // A mutation, so that a session-ended redirect reaches the router's mutation cache, which
  // sends the user to sign-in with a return path.
  const { mutateAsync: changeEntry } = useMutation({
    mutationFn: (input: Parameters<typeof changeOrvenEntryFn>[0]['data']) =>
      changeOrvenEntryFn({ data: input }),
  });
  const runAction = useCallback(
    async (entry: ContentEntrySummaryDto, action: EntryAction) => {
      let result: Awaited<ReturnType<typeof changeOrvenEntryFn>>;
      try {
        result = await changeEntry(
          action === 'publish'
            ? { id: entry.id, action, revision: entry.revision }
            : { id: entry.id, action },
        );
      } catch (error) {
        if (!isRedirect(error)) toast.error('Not changed', { description: 'Try again.' });
        return;
      }
      if (!result.ok) {
        toast.error('Not changed', { description: result.message });
        return;
      }
      toast.success(ACTION_LABEL[action], { description: entry.title });
      queryClient.removeQueries({ queryKey: qk.orven.entry(org, entry.id) });
      await queryClient.invalidateQueries({ queryKey: qk.orven.entries(org) });
      void queryClient.invalidateQueries({ queryKey: qk.orven.overview(org) });
    },
    [changeEntry, org, queryClient],
  );
  const onAction = useCallback(
    (entry: ContentEntrySummaryDto, action: EntryAction) => {
      if (action === 'delete') setPendingDelete(entry);
      else void runAction(entry, action);
    },
    [runAction],
  );
  const fetchNextPage = useCallback(() => void entries.fetchNextPage(), [entries]);

  return (
    <Page>
      <PageHeader
        title="Content"
        description="Entries in this OrvenCMS organization, newest last, in the configured locale."
        actions={
          type && permissions.has('content:create') ? (
            <Button render={<Link to="/orven/content/new" search={{ type: type.name }} />}>
              <FilePlusIcon data-icon="inline-start" />
              New {type.label.toLowerCase()}
            </Button>
          ) : null
        }
      />

      {types.length === 0 ? (
        <p className="text-sm text-muted-foreground">This OrvenCMS server has no content types.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SimpleSelect
              ariaLabel="Content type"
              value={type?.name ?? null}
              options={types
                .filter((t) => t.kind === 'collection')
                .map((t) => ({ value: t.name, label: t.pluralLabel }))}
              onChange={(value) =>
                void navigate({ search: (prev) => ({ ...prev, type: value ?? undefined }) })
              }
            />
            <SimpleSelect
              ariaLabel="Status"
              value={search.status ?? 'all'}
              options={[
                { value: 'all', label: 'All statuses' },
                ...ORVEN_STATUSES.map((s) => ({ value: s, label: ORVEN_STATUS_LABELS[s] })),
              ]}
              onChange={(value) =>
                void navigate({
                  search: (prev) => ({
                    ...prev,
                    status: value === 'all' || value === null ? undefined : value,
                  }),
                })
              }
            />
            <InputGroup className="max-w-xs">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                value={text}
                placeholder="Filter loaded entries"
                aria-label="Filter loaded entries by title or slug"
                onChange={(event) => {
                  setText(event.target.value);
                  debouncer.maybeExecute(event.target.value);
                }}
              />
              <InputGroupAddon align="inline-end">
                <AppHotkeyKbd id="list.search" />
              </InputGroupAddon>
            </InputGroup>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {terms.length > 0
                ? `${rows.length} of ${loaded.length} loaded`
                : `${loaded.length}${entries.hasNextPage ? '+' : ''} entries`}
            </p>
          </div>

          {entries.isError ? (
            <ErrorState error={entries.error} onRetry={() => void entries.refetch()} />
          ) : loaded.length === 0 && !entries.isPending ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No {type?.pluralLabel.toLowerCase() ?? 'entries'}
              {search.status ? ` with status “${ORVEN_STATUS_LABELS[search.status]}”` : ''} yet.
            </p>
          ) : (
            <EntriesTable
              rows={rows}
              terms={terms}
              hasNextPage={entries.hasNextPage}
              isFetchingNextPage={entries.isFetchingNextPage}
              fetchNextPage={fetchNextPage}
              permissions={permissions}
              onAction={onAction}
            />
          )}
        </>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`Delete “${pendingDelete?.title ?? ''}”?`}
        description="OrvenCMS deletes the entry and its version history. This cannot be undone."
        confirmLabel="Delete"
        onConfirm={async () => {
          if (pendingDelete) await runAction(pendingDelete, 'delete');
          setPendingDelete(null);
        }}
      />
    </Page>
  );
}
