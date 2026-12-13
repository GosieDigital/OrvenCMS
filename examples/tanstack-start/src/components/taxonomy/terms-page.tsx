import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { MoreHorizontalIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { toast } from '@/components/ui/toast';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { ClientTable, clientColumnHelper } from '@/components/app/client-table';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { NameSlugDialog } from '@/components/app/name-slug-dialog';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState } from '@/components/app/route-states';
import { useNewActionOverride } from '@/components/shell/new-action';
import { formatDate, formatNumber } from '@/lib/format';
import { termsQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { searchTerms } from '@/lib/search-terms';
import type { TaxonomyTerm } from '@/lib/types';
import { deleteTermFn, saveTermFn } from '@/server/functions/workspace.functions';

const COPY = {
  category: {
    title: 'Categories',
    noun: 'category',
    description:
      'Each entry belongs to at most one category. Categories shape navigation and delivery feeds.',
  },
  tag: {
    title: 'Tags',
    noun: 'tag',
    description:
      'Tags are free-form labels. An entry can carry several, and they never affect URLs.',
  },
} as const;

/** Categories and tags share this page: the same table, dialog and server functions. */
export function TermsPage({
  kind,
  workspaceId,
}: {
  kind: 'category' | 'tag';
  workspaceId: string;
}) {
  const copy = COPY[kind];
  const queryClient = useQueryClient();
  const query = useQuery(termsQuery(workspaceId, kind));
  const save = useServerFn(saveTermFn);
  const remove = useServerFn(deleteTermFn);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<TaxonomyTerm | 'new' | null>(null);
  const [deleting, setDeleting] = useState<TaxonomyTerm | null>(null);
  const terms = searchTerms(filter);

  useNewActionOverride(() => setEditing('new'), editing === null);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: qk.terms(workspaceId, kind) }),
      queryClient.invalidateQueries({ queryKey: qk.lookups(workspaceId) }),
      queryClient.invalidateQueries({ queryKey: qk.content.all(workspaceId), refetchType: 'none' }),
    ]);

  const columns = useMemo(() => {
    const helper = clientColumnHelper<TaxonomyTerm>();
    return helper.columns([
      helper.accessor('name', {
        header: 'Name',
        cell: (info) => (
          <Link
            to="/content"
            search={
              kind === 'category'
                ? { category: info.row.original.id }
                : { tag: info.row.original.id }
            }
            className="font-medium hover:underline"
          >
            <HighlightMatches text={info.getValue()} terms={terms} />
          </Link>
        ),
      }),
      helper.accessor('slug', {
        header: 'Slug',
        cell: (info) => (
          <span className="font-mono text-xs text-muted-foreground">{info.getValue()}</span>
        ),
      }),
      helper.accessor('description', {
        header: 'Description',
        enableSorting: false,
        cell: (info) => (
          <span className="line-clamp-1 max-w-md text-muted-foreground">
            {info.getValue() ? <HighlightMatches text={info.getValue()} terms={terms} /> : '—'}
          </span>
        ),
      }),
      helper.accessor('entryCount', {
        header: 'Entries',
        meta: { align: 'right' },
        cell: (info) => formatNumber(info.getValue()),
      }),
      helper.accessor('publishedCount', {
        header: 'Published',
        meta: { align: 'right' },
        cell: (info) => formatNumber(info.getValue()),
      }),
      helper.accessor('createdAt', {
        header: 'Created',
        cell: (info) => (
          <span className="num text-muted-foreground">{formatDate(info.getValue())}</span>
        ),
      }),
      helper.display({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: (info) => (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Actions for ${info.row.original.name}`}
                />
              }
            >
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setEditing(info.row.original)}>
                <PencilIcon />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(info.row.original)}
              >
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      }),
    ]);
    // `terms` changes with the filter text; rebuild so highlighting follows it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, kind]);

  const data = query.data ?? [];

  return (
    <Page>
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <Button onClick={() => setEditing('new')}>
            <PlusIcon data-icon="inline-start" />
            New {copy.noun}
            <AppHotkeyKbd id="content.new" className="ml-1" />
          </Button>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="w-full max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={`Filter ${copy.title.toLowerCase()}`}
            aria-label={`Filter ${copy.title.toLowerCase()}`}
          />
        </InputGroup>
        <p className="num text-xs text-muted-foreground" aria-live="polite">
          {query.isSuccess ? `${formatNumber(data.length)} ${copy.title.toLowerCase()}` : null}
        </p>
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <ClientTable
          caption={copy.title}
          data={data}
          columns={columns}
          globalFilter={filter}
          initialSorting={[{ id: 'entryCount', desc: true }]}
          getRowId={(row) => row.id}
          empty={
            query.isPending
              ? 'Loading…'
              : filter
                ? `No ${copy.title.toLowerCase()} match “${filter}”.`
                : `No ${copy.title.toLowerCase()} yet. Create the first one.`
          }
        />
      )}

      <NameSlugDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        noun={copy.noun}
        initial={editing && editing !== 'new' ? editing : null}
        onSave={({ id, ...term }) => save({ data: { kind, term: { ...term, id } } })}
        onSaved={async () => {
          await invalidate();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${copy.noun} “${deleting?.name ?? ''}”?`}
        description={
          deleting?.entryCount
            ? `${formatNumber(deleting.entryCount)} entries use it. They stay, without this ${copy.noun}. This can't be undone.`
            : `No entries use it. This can't be undone.`
        }
        confirmLabel={`Delete ${copy.noun}`}
        onConfirm={async () => {
          if (!deleting) return;
          const result = await remove({ data: { kind, id: deleting.id } });
          if (!result.ok) {
            toast.error('Not deleted', { description: result.message });
            return;
          }
          toast.success(`Deleted ${deleting.name}`);
          await invalidate();
        }}
      />
    </Page>
  );
}
