import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/app/route-states';
import { TermsPage } from '@/components/taxonomy/terms-page';
import { termsQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/tags')({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(termsQuery(context.workspaceId, 'tag')),
  staticData: { crumb: 'Tags' },
  head: () => ({ meta: [{ title: 'Tags · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: function TagsPage() {
    const { workspaceId } = Route.useRouteContext();
    return <TermsPage kind="tag" workspaceId={workspaceId} />;
  },
});
