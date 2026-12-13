import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { PageSkeleton } from '@/components/app/route-states';
import { ConnectedEditor } from '@/components/orven/connected-editor';
import { orvenContentTypesQuery, orvenEntryQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/orven/content/$id')({
  loader: async ({ context, params }) => {
    const [entry] = await Promise.all([
      context.queryClient.ensureQueryData(orvenEntryQuery(context.workspaceId, params.id)),
      context.queryClient.ensureQueryData(orvenContentTypesQuery(context.workspaceId)),
    ]);
    return { crumb: entry.entry.title || 'Untitled' };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.crumb ?? 'Entry'} · OrvenCMS` }] }),
  pendingComponent: PageSkeleton,
  component: EditConnectedEntryPage,
});

function EditConnectedEntryPage() {
  const { id } = Route.useParams();
  const { workspaceId } = Route.useRouteContext();
  const { data: entry } = useSuspenseQuery(orvenEntryQuery(workspaceId, id));
  const { data: types } = useSuspenseQuery(orvenContentTypesQuery(workspaceId));
  const type = types.find((t) => t.name === entry.entry.contentType) ?? {
    name: entry.entry.contentType,
    label: entry.entry.contentType,
    pluralLabel: entry.entry.contentType,
    kind: 'collection' as const,
    editable: false,
  };
  return <ConnectedEditor key={entry.entry.id} contentType={type} entry={entry} />;
}
