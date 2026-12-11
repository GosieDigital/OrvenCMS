import type { BrandDto, LocationDto, OpeningPeriod, OrganizationDto } from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { RequireOrganization } from '../components/Guards';
import { OpeningHoursEditor } from '../components/OpeningHoursEditor';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  PageHeader,
} from '../components/ui';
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

/** Edits name and description; archives or restores (GAS-01, ADR 0017). */
function BrandDialog(props: {
  organizationId: string;
  brand: BrandDto;
  onClose: () => void;
  onChanged: () => void;
}) {
  const api = useApi();
  const { brand } = props;
  const archived = brand.archivedAt !== null;
  const [name, setName] = useState(brand.name);
  const [description, setDescription] = useState(brand.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      props.onChanged();
      props.onClose();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };
  const options = { revision: brand.revision };
  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void run(() =>
      api.brands.update(
        props.organizationId,
        brand.id,
        { name, description: description.trim() === '' ? null : description },
        options,
      ),
    );
  };
  return (
    <Dialog
      open
      onClose={props.onClose}
      title={`Brand: ${brand.name}`}
      description={
        archived
          ? 'Archived brands are read-only and take no new locations, dishes, pages or media.'
          : 'Archiving keeps everything and can be undone. Archive its locations first.'
      }
    >
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <form className="form" onSubmit={save}>
        <Field label="Brand name">
          <input
            className="input"
            required
            disabled={archived || busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Description">
          <textarea
            className="input"
            disabled={archived || busy}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <div className="form__actions">
          {!archived && (
            <Button type="submit" disabled={busy || name.trim() === ''}>
              Save brand
            </Button>
          )}
          {archived ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() => api.brands.restore(props.organizationId, brand.id, options))
              }
            >
              Restore brand
            </Button>
          ) : (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void run(() => api.brands.archive(props.organizationId, brand.id, options))
              }
            >
              Archive brand
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

/** Edits address, time zone and opening hours; archives or restores (GAS-01). */
function LocationDialog(props: {
  organizationId: string;
  location: LocationDto;
  onClose: () => void;
  onChanged: () => void;
}) {
  const api = useApi();
  const { location } = props;
  const archived = location.archivedAt !== null;
  const [form, setForm] = useState({
    name: location.name,
    timeZone: location.timeZone,
    line1: location.address.line1,
    postalCode: location.address.postalCode,
    city: location.address.city,
    countryCode: location.address.countryCode,
  });
  const [openingHours, setOpeningHours] = useState<OpeningPeriod[]>(location.openingHours);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => {
    setForm({ ...form, [key]: event.target.value });
  };
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      props.onChanged();
      props.onClose();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };
  const options = { revision: location.revision };
  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void run(() =>
      api.locations.update(
        props.organizationId,
        location.id,
        {
          name: form.name,
          timeZone: form.timeZone,
          address: {
            ...location.address,
            line1: form.line1,
            postalCode: form.postalCode,
            city: form.city,
            countryCode: form.countryCode,
          },
          openingHours,
        },
        options,
      ),
    );
  };
  const disabled = archived || busy;
  return (
    <Dialog
      open
      onClose={props.onClose}
      title={`Location: ${location.name}`}
      description={
        archived
          ? 'Archived locations are read-only and take no new pages or media.'
          : 'Changes are shown to guests as soon as you save.'
      }
    >
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <form className="form" onSubmit={save}>
        <Field label="Location name">
          <input
            className="input"
            required
            disabled={disabled}
            value={form.name}
            onChange={set('name')}
          />
        </Field>
        <Field label="Street address">
          <input
            className="input"
            required
            disabled={disabled}
            value={form.line1}
            onChange={set('line1')}
          />
        </Field>
        <div className="form__row">
          <Field label="Postal code">
            <input
              className="input"
              required
              disabled={disabled}
              value={form.postalCode}
              onChange={set('postalCode')}
            />
          </Field>
          <Field label="City">
            <input
              className="input"
              required
              disabled={disabled}
              value={form.city}
              onChange={set('city')}
            />
          </Field>
        </div>
        <div className="form__row">
          <Field label="Country" hint="ISO code, e.g. DE">
            <input
              className="input"
              required
              maxLength={2}
              disabled={disabled}
              value={form.countryCode}
              onChange={set('countryCode')}
            />
          </Field>
          <Field label="Time zone" hint="IANA, e.g. Europe/Berlin">
            <input
              className="input"
              required
              disabled={disabled}
              value={form.timeZone}
              onChange={set('timeZone')}
            />
          </Field>
        </div>
        <OpeningHoursEditor value={openingHours} onChange={setOpeningHours} disabled={disabled} />
        <div className="form__actions">
          {!archived && (
            <Button type="submit" disabled={busy}>
              Save location
            </Button>
          )}
          {archived ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() => api.locations.restore(props.organizationId, location.id, options))
              }
            >
              Restore location
            </Button>
          ) : (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void run(() => api.locations.archive(props.organizationId, location.id, options))
              }
            >
              Archive location
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function LocationsView(props: { organization: OrganizationDto }) {
  const api = useApi();
  const id = props.organization.id;
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<
    { kind: 'brand'; brand: BrandDto } | { kind: 'location'; location: LocationDto } | null
  >(null);
  const load = useCallback(async () => {
    const [brands, locations] = await Promise.all([
      api.brands.list(id, { limit: 200, includeArchived: true }),
      api.locations.list(id, { limit: 200, includeArchived: true }),
    ]);
    return { brands: brands.data, locations: locations.data };
  }, [api, id]);
  const { data, error, reload } = useAsync(load);
  const allBrands = data?.brands ?? [];
  const activeBrands = allBrands.filter((brand) => brand.archivedAt === null);
  const brands = showArchived ? allBrands : activeBrands;
  const locations = (data?.locations ?? []).filter(
    (location) => showArchived || location.archivedAt === null,
  );
  const archivedCount =
    allBrands.length -
    activeBrands.length +
    (data?.locations ?? []).filter((location) => location.archivedAt !== null).length;
  const brandName = (brandId: string) =>
    allBrands.find((brand) => brand.id === brandId)?.name ?? '—';

  return (
    <div className="grid grid--two">
      <div className="grid">
        {error !== undefined && <Alert tone="error">{describeError(error)}</Alert>}
        <label className="checkbox">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />{' '}
          Show archived ({String(archivedCount)})
        </label>
        <Card title="Locations" flush>
          {data && locations.length === 0 ? (
            <EmptyState title="No locations yet">Add your first venue with the form.</EmptyState>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Location</th>
                  <th>Brand</th>
                  <th>Address</th>
                  <th>Time zone</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {locations.map((location) => (
                  <tr key={location.id}>
                    <td>
                      <strong>{location.name}</strong>{' '}
                      {location.archivedAt !== null && <Badge>Archived</Badge>}
                      <div className="mono muted">{location.slug}</div>
                    </td>
                    <td>{brandName(location.brandId)}</td>
                    <td className="muted">{formatAddress(location.address)}</td>
                    <td className="muted">{location.timeZone}</td>
                    <td>
                      <Button
                        variant="secondary"
                        size="small"
                        aria-label={`Edit location ${location.name}`}
                        onClick={() => setEditing({ kind: 'location', location })}
                      >
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title={`Brands (${String(activeBrands.length)})`}>
          <ul className="inline-list" style={{ marginBottom: 12 }}>
            {brands.map((brand) => (
              <li key={brand.id}>
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Edit brand ${brand.name}`}
                  onClick={() => setEditing({ kind: 'brand', brand })}
                >
                  {brand.name}
                </Button>
                {brand.archivedAt !== null && <Badge>Archived</Badge>}
              </li>
            ))}
          </ul>
          <CreateBrandForm organizationId={id} onCreated={reload} />
        </Card>
      </div>
      <Card title="New location">
        <CreateLocationForm organizationId={id} brands={activeBrands} onCreated={reload} />
      </Card>
      {editing?.kind === 'brand' && (
        <BrandDialog
          organizationId={id}
          brand={editing.brand}
          onClose={() => setEditing(null)}
          onChanged={reload}
        />
      )}
      {editing?.kind === 'location' && (
        <LocationDialog
          organizationId={id}
          location={editing.location}
          onClose={() => setEditing(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}

export function LocationsPage() {
  return (
    <>
      <PageHeader
        title="Locations"
        description="Brands and the venues that belong to them. Archive instead of deleting: archived records keep their content and can be restored."
      />
      <RequireOrganization>
        {(organization) => <LocationsView organization={organization} />}
      </RequireOrganization>
    </>
  );
}
