import { useState, type SubmitEvent } from 'react';
import { Alert, Button, Card, Field, PageHeader } from '../components/ui';
import { describeError, getApi, problemIssues, useApi } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { passwordHints } from '../lib/password';
import { useSession } from '../lib/session';
import { defaultApiUrl, updateSettings, useSettings } from '../lib/settings';

function ChangePasswordForm() {
  const api = useApi();
  const session = useSession();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const hints = passwordHints(newPassword, [
    session.user.displayName ?? '',
    session.user.email ?? '',
    session.user.email?.split('@')[0] ?? '',
  ]);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setResult(null);
    if (newPassword !== confirm) {
      setResult({ tone: 'error', message: 'The new passwords do not match.' });
      return;
    }
    setBusy(true);
    try {
      await api.auth.changePassword({ currentPassword, newPassword });
      setCurrent('');
      setNew('');
      setConfirm('');
      setResult({
        tone: 'success',
        message: 'Password changed. Your other sessions have been signed out.',
      });
    } catch (error) {
      const issue = problemIssues(error)[0];
      setResult({ tone: 'error', message: issue ? issue.message : describeError(error) });
    } finally {
      setBusy(false);
    }
  };

  if (session.authMethod !== 'session') {
    return (
      <p className="muted">
        You signed in through an identity provider; manage your password there.
      </p>
    );
  }
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {result && <Alert tone={result.tone}>{result.message}</Alert>}
      <Field label="Current password" required>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(event) => setCurrent(event.target.value)}
        />
      </Field>
      <Field
        label="New password"
        required
        hint={hints
          .filter((hint) => !hint.met)
          .map((hint) => hint.label)
          .join(' · ')}
      >
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={newPassword}
          onChange={(event) => setNew(event.target.value)}
        />
      </Field>
      <Field label="Confirm new password" required>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Change password'}
      </Button>
    </form>
  );
}

/** Developer option: point the admin at another API base URL (same-origin by default). */
function ApiConnection() {
  const settings = useSettings();
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setResult(null);
    try {
      await getApi(apiUrl).system.health();
      updateSettings({ apiUrl });
      setResult({ tone: 'success', message: 'API reachable. Sign in again if prompted.' });
    } catch (error) {
      setResult({ tone: 'error', message: describeError(error) });
    }
  };

  return (
    <details className="disclosure">
      <summary>Advanced: API connection</summary>
      <form className="form" onSubmit={(event) => void save(event)}>
        {result && <Alert tone={result.tone}>{result.message}</Alert>}
        <Field
          label="API base URL"
          hint={`Default: "${defaultApiUrl()}" (${defaultApiUrl() === '' ? 'same origin' : 'development proxy'}). Session cookies only work on the same origin.`}
        >
          <input
            className="input"
            value={apiUrl}
            onChange={(event) => setApiUrl(event.target.value)}
          />
        </Field>
        <div className="form__actions">
          <Button type="submit" variant="secondary">
            Save and test
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setApiUrl(defaultApiUrl());
              updateSettings({ apiUrl: defaultApiUrl() });
            }}
          >
            Reset to default
          </Button>
        </div>
      </form>
    </details>
  );
}

export function SettingsPage() {
  const session = useSession();
  return (
    <>
      <PageHeader title="Settings" description="Your account and how this admin connects." />
      <div className="grid grid--two">
        <Card title="Change password">
          <ChangePasswordForm />
        </Card>
        <div className="grid">
          <Card title="Account">
            <dl className="summary">
              <dt>Name</dt>
              <dd>{session.user.displayName ?? '—'}</dd>
              <dt>Email</dt>
              <dd>{session.user.email ?? '—'}</dd>
              <dt>Session expires</dt>
              <dd>{session.expiresAt ? formatDateTime(session.expiresAt) : '—'}</dd>
            </dl>
          </Card>
          <Card title="Connection">
            <ApiConnection />
          </Card>
        </div>
      </div>
    </>
  );
}
