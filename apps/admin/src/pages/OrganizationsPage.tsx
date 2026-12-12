import type { OrganizationDto } from '@orven/sdk';
import { useState, type SubmitEvent } from 'react';
import { Alert, Button, Card, EmptyState, Field, PageHeader } from '../components/ui';
import { describeError, useApi } from '../lib/api';
import { formatDate } from '../lib/format';
import { canUpdateOrganization } from '../lib/hospitality-permissions';
import { useOrganizations } from '../lib/organization';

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

/** Name, default locale and currency of the current organization (GAS-01). */
function EditOrganizationForm(props: { organization: OrganizationDto; onSaved: () => void }) {
  const api = useApi();
  const { organization } = props;
  const [name, setName] = useState(organization.name);
  const [defaultLocale, setLocale] = useState(organization.defaultLocale);
  const [defaultCurrency, setCurrency] = useState(organization.defaultCurrency);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api.organizations.update(
        organization.id,
        { name, defaultLocale, defaultCurrency },
        { revision: organization.revision },
      );
      setSaved(true);
      props.onSaved();
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      {saved && <Alert tone="success">Organization saved.</Alert>}
      <Field label="Organization name">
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
      <p className="muted">The slug ({organization.slug}) cannot be changed.</p>
      <Button type="submit" disabled={saving || name.trim() === ''}>
        {saving ? 'Saving…' : 'Save organization'}
      </Button>
    </form>
  );
}

export function OrganizationsPage() {
  const { organizations, current, select, reload, error, canAt } = useOrganizations();
  const mayUpdate = canUpdateOrganization(canAt);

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
            <EmptyState title="No organizations">Create one to get started.</EmptyState>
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
        {current && mayUpdate && (
          <Card title="Current organization">
            <EditOrganizationForm key={current.id} organization={current} onSaved={reload} />
          </Card>
        )}
        <Card title="New organization">
          {/* Needs the platform grant platform:create-organization (ADR 0014), which the
              organization access does not report; the server answers 403 without it. */}
          <p className="muted">Creating organizations needs a platform grant from your operator.</p>
          <CreateOrganizationForm
            onCreated={(id) => {
              select(id);
              reload();
            }}
          />
        </Card>
      </div>
    </>
  );
}
