import { createOrvenClient } from '@orven/sdk';
import { useState, type SubmitEvent } from 'react';
import { Alert, Button, Card, Field, PageHeader } from '../components/ui';
import { describeError } from '../lib/api';
import { updateSettings, useSettings } from '../lib/settings';

export function SettingsPage() {
  const settings = useSettings();
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [token, setToken] = useState(settings.token);
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setResult(null);
    try {
      const client = createOrvenClient({ baseUrl: apiUrl, token });
      const organizations = await client.organizations.list();
      updateSettings({ apiUrl, token: token.trim() });
      setResult({
        tone: 'success',
        message: `Connected. ${String(organizations.data.length)} organization(s) available.`,
      });
    } catch (error) {
      setResult({ tone: 'error', message: describeError(error) });
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="How this admin connects to your OrvenCMS server." />
      <div className="grid grid--two">
        <Card title="Connection">
          <form className="form" onSubmit={(event) => void save(event)}>
            {result && <Alert tone={result.tone}>{result.message}</Alert>}
            <Field
              label="API URL"
              hint='"/api" uses the development proxy to http://localhost:3000'
            >
              <input
                className="input"
                required
                value={apiUrl}
                onChange={(event) => setApiUrl(event.target.value)}
              />
            </Field>
            <Field
              label="Access token"
              hint="Bearer token from your identity provider, or `pnpm --filter @orven/server token` locally"
            >
              <textarea
                className="textarea mono"
                value={token}
                spellCheck={false}
                onChange={(event) => setToken(event.target.value)}
              />
            </Field>
            <Button type="submit">Save and test connection</Button>
          </form>
        </Card>
        <Card title="About">
          <p className="muted" style={{ marginTop: 0 }}>
            The token is stored in this browser&apos;s local storage. Production deployments should
            use an OIDC login flow (planned) instead of pasted tokens.
          </p>
        </Card>
      </div>
    </>
  );
}
