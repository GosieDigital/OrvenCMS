import type { SetupStatus } from '@orven/sdk';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '../components/ui';
import { describeError } from '../lib/api';
import { useAuth } from '../lib/session';

export function AuthLayout(props: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth__panel" aria-labelledby="auth-title">
        <div className="brand-mark brand-mark--dark">
          <span className="brand-mark__logo" aria-hidden="true" />
          OrvenCMS
        </div>
        <h1 id="auth-title" className="auth__title">
          {props.title}
        </h1>
        {props.description && <p className="muted auth__description">{props.description}</p>}
        {props.children}
      </main>
    </div>
  );
}

/** Cloud deployments sign in through the cloud identity provider, not with a password. */
export function CloudSignIn() {
  return (
    <AuthLayout title="Sign in" description="This OrvenCMS instance is managed in the cloud.">
      <Alert tone="info">
        Sign-in happens through your organization&apos;s cloud identity provider. Open the admin
        from your cloud dashboard to continue. There is no setup wizard or password sign-in here.
      </Alert>
    </AuthLayout>
  );
}

export function LoginPage(props: { setup: SetupStatus; notice: string | null }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (!props.setup.passwordLogin) return <CloudSignIn />;

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Sign in" description="Sign in to manage your restaurants and content.">
      <form className="form" onSubmit={(event) => void submit(event)}>
        {props.notice && error === null && <Alert tone="info">{props.notice}</Alert>}
        {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
        <Field label="Email">
          <input
            className="input"
            type="email"
            name="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password">
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <p className="field__hint">
          Forgot your password? An administrator can reset it with{' '}
          <code>pnpm --filter @orven/server admin reset-password</code> on the server.
        </p>
      </form>
    </AuthLayout>
  );
}
