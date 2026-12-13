import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { PageSkeleton } from '@/components/app/route-states';
import { ContentEditor } from '@/components/editor/content-editor';
import { contentDetailQuery, lookupsQuery, settingsQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/content/$id')({
  loader: async ({ context, params }) => {
    const [entry] = await Promise.all([
      context.queryClient.ensureQueryData(contentDetailQuery(context.workspaceId, params.id)),
      context.queryClient.ensureQueryData(lookupsQuery(context.workspaceId)),
      context.queryClient.ensureQueryData(settingsQuery(context.workspaceId)),
    ]);
    return { crumb: entry.title };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.crumb ?? 'Entry'} · OrvenCMS` }] }),
  pendingComponent: PageSkeleton,
  component: EditEntryPage,
});

function EditEntryPage() {
  const { id } = Route.useParams();
  const { workspaceId } = Route.useRouteContext();
  const { data: entry } = useSuspenseQuery(contentDetailQuery(workspaceId, id));
  const { data: lookups } = useSuspenseQuery(lookupsQuery(workspaceId));
  const { data: settings } = useSuspenseQuery(settingsQuery(workspaceId));
  return (
    <ContentEditor
      // Remount when navigating between entries so the form starts from the new entry.
      key={entry.id}
      entry={entry}
      lookups={lookups}
      defaults={{ type: settings.defaultContentType, authorId: settings.defaultAuthorId }}
    />
  );
}
