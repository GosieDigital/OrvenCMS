import type { BrandDto, OrganizationDto } from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { RequireOrganization } from '../components/Guards';
import { Alert, Button, Card, EmptyState, Field, PageHeader } from '../components/ui';
import { describeError, useApi } from '../lib/api';
import { formatAddress } from '../lib/format';
import { useAsync } from '../lib/use-async';

function CreateBrandForm(props: { organizationId: string; onCreated: () => void }) {
  const api = useApi();
  const [name, setName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api.brands.create(props.organizationId, { name });
      setName('');
      props.onCreated();
    } catch (caught) {
      setError(caught);
    }
  };
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <Field label="Brand name">
        <input
          className="input"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={name.trim() === ''}>
        Add brand
      </Button>
    </form>
  );
}

const EMPTY_LOCATION = {
  name: '',
  timeZone: 'Europe/Berlin',
  line1: '',
  postalCode: '',
  city: '',
  countryCode: 'DE',
};

function CreateLocationForm(props: {
  organizationId: string;
  brands: BrandDto[];
  onCreated: () => void;
}) {
  const api = useApi();
  const [brandId, setBrandId] = useState('');
  const [form, setForm] = useState(EMPTY_LOCATION);
  const [error, setError] = useState<unknown>(null);
  const selectedBrand = brandId !== '' ? brandId : (props.brands[0]?.id ?? '');
  const set = (key: keyof typeof EMPTY_LOCATION) => (event: { target: { value: string } }) => {
    setForm({ ...form, [key]: event.target.value });
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api.locations.create(props.organizationId, selectedBrand, {
        name: form.name,
        timeZone: form.timeZone,
        address: {
          line1: form.line1,
          postalCode: form.postalCode,
          city: form.city,
          countryCode: form.countryCode,
        },
      });
      setForm(EMPTY_LOCATION);
      props.onCreated();
    } catch (caught) {
      setError(caught);
    }
  };

  if (props.brands.length === 0)
    return <p className="muted">Create a brand first – every location belongs to a brand.</p>;
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <Field label="Brand">
        <select
          className="select"
          value={selectedBrand}
          onChange={(event) => setBrandId(event.target.value)}
        >
          {props.brands.map((brand) => (
            <option key={brand.id} value={brand.id}>
              {brand.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Location name">
        <input className="input" required value={form.name} onChange={set('name')} />
      </Field>
      <Field label="Street address">
        <input className="input" required value={form.line1} onChange={set('line1')} />
      </Field>
      <div className="form__row">
        <Field label="Postal code">
          <input className="input" required value={form.postalCode} onChange={set('postalCode')} />
        </Field>
        <Field label="City">
          <input className="input" required value={form.city} onChange={set('city')} />
        </Field>
      </div>
      <div className="form__row">
        <Field label="Country" hint="ISO code, e.g. DE">
          <input
            className="input"
            required
            maxLength={2}
            value={form.countryCode}
            onChange={set('countryCode')}
          />
        </Field>
        <Field label="Time zone" hint="IANA, e.g. Europe/Berlin">
          <input className="input" required value={form.timeZone} onChange={set('timeZone')} />
        </Field>
      </div>
      <Button type="submit">Create location</Button>
    </form>
  );
}

function LocationsView(props: { organization: OrganizationDto }) {
  const api = useApi();
  const id = props.organization.id;
  const load = useCallback(async () => {
    const [brands, locations] = await Promise.all([
      api.brands.list(id, { limit: 200 }),
      api.locations.list(id, { limit: 200 }),
    ]);
    return { brands: brands.data, locations: locations.data };
  }, [api, id]);
  const { data, error, reload } = useAsync(load);
  const brands = data?.brands ?? [];
  const brandName = (brandId: string) => brands.find((brand) => brand.id === brandId)?.name ?? '—';

  return (
    <div className="grid grid--two">
      <div className="grid">
        {error !== undefined && <Alert tone="error">{describeError(error)}</Alert>}
        <Card title="Locations" flush>
          {data?.locations.length === 0 ? (
            <EmptyState title="No locations yet">Add your first venue with the form.</EmptyState>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Location</th>
                  <th>Brand</th>
                  <th>Address</th>
                  <th>Time zone</th>
                </tr>
              </thead>
              <tbody>
                {(data?.locations ?? []).map((location) => (
                  <tr key={location.id}>
                    <td>
                      <strong>{location.name}</strong>
                      <div className="mono muted">{location.slug}</div>
                    </td>
                    <td>{brandName(location.brandId)}</td>
                    <td className="muted">{formatAddress(location.address)}</td>
                    <td className="muted">{location.timeZone}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title={`Brands (${String(brands.length)})`}>
          <div style={{ marginBottom: 12 }}>
            {brands.map((brand) => (
              <span key={brand.id} className="badge">
                {brand.name}
              </span>
            ))}
          </div>
          <CreateBrandForm organizationId={id} onCreated={reload} />
        </Card>
      </div>
      <Card title="New location">
        <CreateLocationForm organizationId={id} brands={brands} onCreated={reload} />
      </Card>
    </div>
  );
}

export function LocationsPage() {
  return (
    <>
      <PageHeader title="Locations" description="Brands and the venues that belong to them." />
      <RequireOrganization>
        {(organization) => <LocationsView organization={organization} />}
      </RequireOrganization>
    </>
  );
}
