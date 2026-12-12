import { createFileRoute } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { clearTabContext } from '@/lib/tab-context';

/**
 * Where a tab goes when it no longer matches the browser's session (connected mode, Phase 3A.1):
 * another tab signed in to a different account, or the tab's organization is no longer one of
 * the user's memberships. The tab's cached data is dropped before this page shows, and the page
 * itself shows none. Continuing loads the app from scratch with the current session.
 */
const searchSchema = z.object({
  reason: z.enum(['account', 'workspace']).catch('account'),
});

export const Route = createFileRoute('/session-changed')({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: 'Session changed · OrvenCMS' }] }),
  component: SessionChangedPage,
});

const TEXT = {
  account: {
    title: 'You signed in to another account',
    description:
      'Another tab of this browser signed in to a different OrvenCMS account. This tab showed ' +
      'the previous account, so its content was closed. Nothing was saved to the new account.',
  },
  workspace: {
    title: 'This organization is no longer available',
    description:
      'The organization this tab was using is not one of your memberships any more. Nothing ' +
      'was read or saved in another organization instead.',
  },
} as const;

function SessionChangedPage() {
  const { reason } = Route.useSearch();
  const queryClient = useQueryClient();
  useEffect(() => {
    // Also when the page is opened directly: nothing of the previous context stays.
    queryClient.clear();
    clearTabContext();
  }, [queryClient]);
  const text = TEXT[reason];

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-md" data-testid="session-changed">
        <CardHeader>
          <CardTitle>
            <h1>{text.title}</h1>
          </CardTitle>
          <CardDescription>{text.description}</CardDescription>
        </CardHeader>
        <CardFooter>
          {/* A full page load: no state of the previous context survives in this tab. */}
          <Button onClick={() => window.location.assign('/')}>
            <RefreshCwIcon data-icon="inline-start" />
            Continue
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
