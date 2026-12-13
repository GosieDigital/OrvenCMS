import { useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { LayersIcon, PlusIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { NameSlugDialog } from '@/components/app/name-slug-dialog';
import { Page, PageHeader } from '@/components/app/page-header';
import { RelativeTime } from '@/components/app/relative-time';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { useNewActionOverride } from '@/components/shell/new-action';
import { formatNumber } from '@/lib/format';
import { collectionsQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { saveCollectionFn } from '@/server/functions/workspace.functions';

export const Route = createFileRoute('/_app/collections/')({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(collectionsQuery(context.workspaceId)),
  staticData: { crumb: 'Collections' },
  head: () => ({ meta: [{ title: 'Collections · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: CollectionsPage,
});

function CollectionsPage() {
  const { workspaceId } = Route.useRouteContext();
  const query = useQuery(collectionsQuery(workspaceId));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const save = useServerFn(saveCollectionFn);
  const [creating, setCreating] = useState(false);

  useNewActionOverride(() => setCreating(true), !creating);

  const collections = query.data ?? [];

  return (
    <Page>
      <PageHeader
        title="Collections"
        description="Hand-ordered sets of entries, such as a homepage rail or a seasonal guide. An entry can be in any number of collections."
        actions={
          <Button onClick={() => setCreating(true)}>
            <PlusIcon data-icon="inline-start" />
            New collection
            <AppHotkeyKbd id="content.new" className="ml-1" />
          </Button>
        }
      />
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : collections.length === 0 ? (
        <Empty className="border border-dashed border-border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon />
            </EmptyMedia>
            <EmptyTitle>No collections yet</EmptyTitle>
            <EmptyDescription>
              Group entries for a feature, a landing page or a newsletter.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setCreating(true)}>
              <PlusIcon data-icon="inline-start" />
              New collection
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul className="grid gap-px border border-border bg-border sm:grid-cols-2 xl:grid-cols-3">
          {collections.map((collection) => (
            <li key={collection.id} className="bg-background">
              <Link
                to="/collections/$id"
                params={{ id: collection.id }}
                className="flex h-full flex-col gap-3 p-5 hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-semibold">{collection.name}</h2>
                  <span className="font-mono text-xs text-muted-foreground">
                    /{collection.slug}
                  </span>
                </div>
                <p className="line-clamp-2 text-sm text-muted-foreground">
                  {collection.description || 'No description.'}
                </p>
                <dl className="mt-auto flex gap-6 pt-2 text-xs text-muted-foreground">
                  <div>
                    <dt className="sr-only">Entries</dt>
                    <dd>
                      <span className="num text-base text-foreground">
                        {formatNumber(collection.entryCount)}
                      </span>{' '}
                      entries
                    </dd>
                  </div>
                  <div>
                    <dt className="sr-only">Published</dt>
                    <dd>
                      <span className="num text-base text-foreground">
                        {formatNumber(collection.publishedCount)}
                      </span>{' '}
                      published
                    </dd>
                  </div>
                  <div className="ml-auto self-end">
                    <dt className="sr-only">Updated</dt>
                    <dd>
                      Updated <RelativeTime iso={collection.updatedAt} />
                    </dd>
                  </div>
                </dl>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NameSlugDialog
        open={creating}
        onOpenChange={setCreating}
        noun="collection"
        initial={null}
        descriptionMax={500}
        onSave={(values) => save({ data: values })}
        onSaved={async (id) => {
          await queryClient.invalidateQueries({ queryKey: qk.collections.all(workspaceId) });
          await navigate({ to: '/collections/$id', params: { id } });
        }}
      />
    </Page>
  );
}
