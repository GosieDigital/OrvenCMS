import { createFileRoute, redirect, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useState } from 'react';
import { AlertTriangleIcon, LogInIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { useAppForm } from '@/integrations/form';
import { signInSchema, signInSearchSchema } from '@/lib/orven';
import type { SignInReason } from '@/lib/orven';
import { getSignInStatusFn, signInFn } from '@/server/functions/auth.functions';
import { announceSession } from '@/lib/session-channel';
import { clearTabContext, getTabContext } from '@/lib/tab-context';

/**
 * Connected mode: sign in with an OrvenCMS account (self-hosted password login). The password
 * goes to this app's server function, which forwards it to OrvenCMS once and keeps only the
 * resulting session, in an HttpOnly cookie. The demo has no sign-in and redirects home.
 */
export const Route = createFileRoute('/sign-in')({
  validateSearch: signInSearchSchema,
  beforeLoad: async ({ search }) => {
    const status = await getSignInStatusFn();
    if (status.mode === 'demo') throw redirect({ to: '/', replace: true });
    if (status.signedIn) throw redirect({ href: search.redirect ?? '/', replace: true });
    return { status };
  },
  head: () => ({ meta: [{ title: 'Sign in · OrvenCMS' }] }),
  component: SignInPage,
});

const NOTICES: Record<SignInReason, { title: string; text: string }> = {
  expired: {
    title: 'Session expired',
    text: 'Your OrvenCMS session ended. Sign in again to continue where you left off.',
  },
  'signed-out': { title: 'Signed out', text: 'Sign in to open the workspace.' },
};

function SignInPage() {
  const { status } = Route.useRouteContext();
  const search = Route.useSearch();
  const router = useRouter();
  const queryClient = useQueryClient();
  const signIn = useServerFn(signInFn);
  const [failure, setFailure] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validators: { onSubmit: signInSchema },
    onSubmit: async ({ value }) => {
      setFailure(null);
      const result = await signIn({ data: { ...value, redirect: search.redirect } });
      if (!result.ok) {
        setFailure(result.message);
        form.setFieldValue('password', '');
        return;
      }
      // A different account: this tab forgets its organization and user, and the next shell pins
      // the new ones. The same user signing in again keeps the tab's organization (the server
      // re-checks the membership on every request).
      if (getTabContext()?.userId !== result.userId) clearTabContext();
      // Other tabs that show another account close their content (src/routes/_app.tsx).
      announceSession({ type: 'signed-in', userId: result.userId });
      // Nothing cached for a previous visitor may survive into this session.
      queryClient.clear();
      await router.invalidate();
      await router.navigate({ href: result.redirect, replace: true });
    },
  });

  const notice = search.reason ? NOTICES[search.reason] : null;
  const blocked = status.unreachable || !status.passwordLogin;

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1>Sign in to OrvenCMS</h1>
          </CardTitle>
          <CardDescription>
            Use your OrvenCMS account on <span className="font-mono">{status.apiHost}</span>.
          </CardDescription>
        </CardHeader>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <CardContent className="flex flex-col gap-4">
            {notice && !failure ? (
              <Alert data-testid="sign-in-notice">
                <AlertTitle>{notice.title}</AlertTitle>
                <AlertDescription>{notice.text}</AlertDescription>
              </Alert>
            ) : null}
            {status.unreachable ? (
              <Alert variant="destructive">
                <AlertTriangleIcon />
                <AlertTitle>OrvenCMS is not reachable</AlertTitle>
                <AlertDescription>Check that the server is running, then reload.</AlertDescription>
              </Alert>
            ) : status.setupAvailable ? (
              <Alert variant="destructive">
                <AlertTriangleIcon />
                <AlertTitle>OrvenCMS is not set up yet</AlertTitle>
                <AlertDescription>
                  Complete the setup in the OrvenCMS admin first. This app never runs setup.
                </AlertDescription>
              </Alert>
            ) : !status.passwordLogin ? (
              <Alert variant="destructive">
                <AlertTriangleIcon />
                <AlertTitle>Password sign-in is not available</AlertTitle>
                <AlertDescription>
                  This OrvenCMS deployment uses an identity provider only. The showcase supports
                  self-hosted OrvenCMS.
                </AlertDescription>
              </Alert>
            ) : null}
            {failure ? (
              <Alert variant="destructive" role="alert">
                <AlertTriangleIcon />
                <AlertTitle>Could not sign in</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            ) : null}
            <form.AppField name="email">
              {(field) => <field.TextField label="Email" type="email" autoComplete="username" />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => (
                <field.TextField label="Password" type="password" autoComplete="current-password" />
              )}
            </form.AppField>
          </CardContent>
          <CardFooter className="mt-4">
            <form.Subscribe selector={(state) => state.isSubmitting}>
              {(submitting) => (
                <Button type="submit" className="w-full" disabled={blocked || submitting}>
                  {submitting ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <LogInIcon data-icon="inline-start" />
                  )}
                  {submitting ? 'Signing in…' : 'Sign in'}
                </Button>
              )}
            </form.Subscribe>
          </CardFooter>
        </form>
      </Card>
    </main>
  );
}
