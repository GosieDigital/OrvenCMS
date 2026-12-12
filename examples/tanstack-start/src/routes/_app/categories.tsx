import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/app/route-states';
import { TermsPage } from '@/components/taxonomy/terms-page';
import { termsQuery } from '@/lib/queries';

export const Route = createFileRoute('/_app/categories')({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(termsQuery(context.workspaceId, 'category')),
  staticData: { crumb: 'Categories' },
  head: () => ({ meta: [{ title: 'Categories · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: function CategoriesPage() {
    const { workspaceId } = Route.useRouteContext();
    return <TermsPage kind="category" workspaceId={workspaceId} />;
  },
});
