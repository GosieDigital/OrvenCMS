import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { AlertTriangleIcon, LogInIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import type { SignInReason } from '@/lib/orven';
import { signInFn } from '@/server/functions/auth.functions';

/**
 * Signs the same user in again without leaving the editor (connected mode, Phase 3A.1, F5).
 * The email is fixed to the account this tab shows: the dialog never switches accounts. The
 * password goes to the same sign-in server function as the sign-in page and is not kept. The
 * caller decides what happens next from the returned user id.
 */
export function ReauthDialog({
  open,
  email,
  reason,
  onSignedIn,
  onCancel,
  pendingPublish = false,
}: {
  open: boolean;
  email: string;
  reason: SignInReason;
  onSignedIn: (userId: string) => void;
  onCancel: () => void;
  /** The interrupted action was a publish: say that signing in will not publish by itself. */
  pendingPublish?: boolean;
}) {
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const signIn = useMutation({
    // Called directly (not useServerFn): failures stay here instead of navigating.
    mutationFn: () => signInFn({ data: { email, password } }),
    onSuccess: (result) => {
      setPassword('');
      if (!result.ok) {
        setFailure(result.message);
        return;
      }
      setFailure(null);
      onSignedIn(result.userId);
    },
    onError: () => setFailure('Could not reach the server. Try again.'),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !signIn.isPending) onCancel();
      }}
    >
      <DialogContent className="max-w-sm" data-testid="reauth-dialog">
        <DialogHeader>
          <DialogTitle>{reason === 'expired' ? 'Session expired' : 'Signed out'}</DialogTitle>
          <DialogDescription>
            Your changes are still in this page and have not been saved. Sign in again to save them.
            Nothing is stored in the browser: closing or reloading the page discards them.
            {pendingPublish
              ? ' Nothing was published. After you sign in, you are asked before anything is published.'
              : null}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // React events bubble through portals: keep this submit away from any parent form.
            event.stopPropagation();
            if (password) signIn.mutate();
          }}
        >
          {failure ? (
            <Alert variant="destructive" role="alert">
              <AlertTriangleIcon />
              <AlertTitle>Could not sign in</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel htmlFor="reauth-email">Email</FieldLabel>
            <Input id="reauth-email" value={email} readOnly autoComplete="username" />
          </Field>
          <Field>
            <FieldLabel htmlFor="reauth-password">Password</FieldLabel>
            <Input
              id="reauth-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onCancel} disabled={signIn.isPending}>
              Not now
            </Button>
            <Button type="submit" disabled={!password || signIn.isPending}>
              {signIn.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <LogInIcon data-icon="inline-start" />
              )}
              Sign in
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
