import { createFileRoute, notFound } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { PageSkeleton } from '@/components/app/route-states';
import { ConnectedEditor } from '@/components/orven/connected-editor';
import { orvenContentTypesQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/orven/content/new')({
  validateSearch: z.object({ type: z.string().max(64).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ type: search.type }),
  loader: async ({ context, deps }) => {
    const types = await context.queryClient.ensureQueryData(
      orvenContentTypesQuery(context.workspaceId),
    );
    const type = types.find((t) => t.name === deps.type) ?? types.find((t) => t.editable);
    if (!type || type.kind !== 'collection') throw notFound();
    return { crumb: `New ${type.label.toLowerCase()}`, typeName: type.name };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.crumb ?? 'New entry'} · OrvenCMS` }],
  }),
  pendingComponent: PageSkeleton,
  component: NewConnectedEntryPage,
});

function NewConnectedEntryPage() {
  const { workspaceId } = Route.useRouteContext();
  const { typeName } = Route.useLoaderData();
  const { data: types } = useSuspenseQuery(orvenContentTypesQuery(workspaceId));
  const type = types.find((t) => t.name === typeName);
  if (!type) return null;
  return <ConnectedEditor key={type.name} contentType={type} entry={null} />;
}
