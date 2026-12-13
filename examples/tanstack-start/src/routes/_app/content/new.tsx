import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { PageSkeleton } from '@/components/app/route-states';
import { ContentEditor } from '@/components/editor/content-editor';
import { lookupsQuery, settingsQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/content/new')({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(lookupsQuery(context.workspaceId)),
      context.queryClient.ensureQueryData(settingsQuery(context.workspaceId)),
    ]);
  },
  staticData: { crumb: 'New entry' },
  head: () => ({ meta: [{ title: 'New entry · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: NewEntryPage,
});

function NewEntryPage() {
  const { workspaceId } = Route.useRouteContext();
  const { data: lookups } = useSuspenseQuery(lookupsQuery(workspaceId));
  const { data: settings } = useSuspenseQuery(settingsQuery(workspaceId));
  return (
    <ContentEditor
      // A fresh editor per workspace.
      key={workspaceId}
      entry={null}
      lookups={lookups}
      defaults={{ type: settings.defaultContentType, authorId: settings.defaultAuthorId }}
    />
  );
}
