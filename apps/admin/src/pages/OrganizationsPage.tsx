import { useState, type SubmitEvent } from 'react';
import { Alert, Button, Card, EmptyState, Field, PageHeader } from '../components/ui';
import { describeError, useApi } from '../lib/api';
import { formatDate } from '../lib/format';
import { useOrganizations } from '../lib/organization';
import { useSettings } from '../lib/settings';

function CreateOrganizationForm(props: { onCreated: (id: string) => void }) {
  const api = useApi();
  const [name, setName] = useState('');
  const [defaultLocale, setLocale] = useState('en');
  const [defaultCurrency, setCurrency] = useState('EUR');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const organization = await api.organizations.create({ name, defaultLocale, defaultCurrency });
      setName('');
      props.onCreated(organization.id);
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <Field label="Name">
        <input
          className="input"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <div className="form__row">
        <Field label="Default locale" hint="e.g. en, de, de-AT">
          <input
            className="input"
            value={defaultLocale}
            onChange={(event) => setLocale(event.target.value)}
          />
        </Field>
        <Field label="Currency" hint="ISO 4217">
          <input
            className="input"
            value={defaultCurrency}
            maxLength={3}
            onChange={(event) => setCurrency(event.target.value.toUpperCase())}
          />
        </Field>
      </div>
      <Button type="submit" disabled={saving || name.trim() === ''}>
        {saving ? 'Creating…' : 'Create organization'}
      </Button>
    </form>
  );
}

export function OrganizationsPage() {
  const { token } = useSettings();
  const { organizations, current, select, reload, error } = useOrganizations();

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Tenants you have access to. An organization owns brands, locations and dishes."
      />
      {error !== undefined && error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <div className="grid grid--two">
        <Card title="Your organizations" flush>
          {organizations.length === 0 ? (
            <EmptyState title="No organizations">
              {token ? 'Create one to get started.' : 'Connect in Settings first.'}
            </EmptyState>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Locale</th>
                  <th>Currency</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {organizations.map((organization) => (
                  <tr key={organization.id}>
                    <td>
                      <strong>{organization.name}</strong>
                      <div className="mono muted">{organization.slug}</div>
                    </td>
                    <td>{organization.defaultLocale}</td>
                    <td>{organization.defaultCurrency}</td>
                    <td className="muted">{formatDate(organization.createdAt)}</td>
                    <td>
                      {current?.id === organization.id ? (
                        <span className="badge badge--accent">Current</span>
                      ) : (
                        <Button variant="secondary" onClick={() => select(organization.id)}>
                          Open
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="New organization">
          {token ? (
            <CreateOrganizationForm
              onCreated={(id) => {
                select(id);
                reload();
              }}
            />
          ) : (
            <p className="muted">Connect in Settings first.</p>
          )}
        </Card>
      </div>
    </>
  );
}
