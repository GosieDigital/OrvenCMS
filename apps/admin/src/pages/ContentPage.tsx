import {
  PUBLICATION_STATUSES,
  type ContentSchemaDto,
  type ContentTypeDto,
  type OrganizationDto,
  type PublicationStatus,
} from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { RequireOrganization, RequirePermission } from '../components/Guards';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Link,
  Loading,
  PageHeader,
  StatusBadge,
} from '../components/ui';
import { describeError, problemIssues, useApi } from '../lib/api';
import { templatesFor } from '../lib/content';
import { useContentSchema } from '../lib/content-data';
import { formatDateTime, slugify } from '../lib/format';
import { levelsWith } from '../lib/access';
import { useOrganizations } from '../lib/organization';
import { navigate } from '../lib/router';
import { useAsync } from '../lib/use-async';

function ContentTypeList(props: { schema: ContentSchemaDto }) {
  return (
    <ul className="type-grid">
      {props.schema.contentTypes.map((type) => (
        <li key={type.name}>
          <Link to={`/content/${type.name}`} className="type-card">
            <strong>{type.pluralLabel ?? type.label}</strong>
            <span className="muted">{type.description || `${type.label} entries`}</span>
            <span className="type-card__meta">
              {type.kind === 'single' ? 'Single entry per scope' : 'Collection'}
              {type.source !== 'core' ? ` · ${type.source}` : ''}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function CreateEntryForm(props: {
  organization: OrganizationDto;
  schema: ContentSchemaDto;
  contentType: ContentTypeDto;
}) {
  const api = useApi();
  const { contentType, organization } = props;
  const templates = templatesFor(props.schema, contentType);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  const [locale, setLocale] = useState(organization.defaultLocale);
  const [template, setTemplate] = useState(templates[0]?.name ?? '');
  const { access, canAt } = useOrganizations();
  // Only offer targets where the server reports `content:create` (ADM-01).
  const levels = levelsWith(access, 'content:create', contentType.scopes);
  const [level, setLevel] = useState<'organization' | 'brand' | 'location'>(
    levels[0] ?? contentType.scopes[0] ?? 'organization',
  );
  const [brandId, setBrandId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const loadScopes = useCallback(async () => {
    const [brands, locations] = await Promise.all([
      api.brands.list(organization.id, { limit: 200 }),
      api.locations.list(organization.id, { limit: 200 }),
    ]);
    return { brands: brands.data, locations: locations.data };
  }, [api, organization.id]);
  const scopes = useAsync(contentType.scopes.length > 1 ? loadScopes : null);
  const isCollection = contentType.kind === 'collection';
  const effectiveSlug = slug ?? slugify(title);
  const brands = (scopes.data?.brands ?? []).filter((brand) =>
    level === 'brand'
      ? canAt('content:create', { brandId: brand.id })
      : (scopes.data?.locations ?? []).some(
          (location) =>
            location.brandId === brand.id &&
            canAt('content:create', { brandId: brand.id, locationId: location.id }),
        ),
  );
  const locations = (scopes.data?.locations ?? []).filter(
    (location) =>
      (brandId === '' || location.brandId === brandId) &&
      canAt('content:create', { brandId: location.brandId, locationId: location.id }),
  );

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const location = scopes.data?.locations.find((candidate) => candidate.id === locationId);
      const entry = await api.content.entries.create(organization.id, {
        contentType: contentType.name,
        locale: locale.trim(),
        title: title.trim(),
        ...(isCollection && { slug: effectiveSlug }),
        ...(templates.length > 0 && { template }),
        ...(level === 'brand' && brandId !== '' && { brandId }),
        ...(level === 'location' &&
          location && { brandId: location.brandId, locationId: location.id }),
      });
      navigate(`/content/${contentType.name}/${entry.id}`);
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  const issue = (name: string) =>
    problemIssues(error).find((candidate) => candidate.path[0] === name)?.message;

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      <Field label="Title" required error={issue('title')}>
        <input
          className="input"
          required
          maxLength={300}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      {isCollection && (
        <Field label="Slug" required hint="URL segment of the entry" error={issue('slug')}>
          <input
            className="input mono-input"
            required
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            value={effectiveSlug}
            onChange={(event) => setSlug(event.target.value)}
          />
        </Field>
      )}
      <div className="form__row">
        <Field label="Locale" required hint="e.g. en, de, de-AT" error={issue('locale')}>
          <input
            className="input"
            required
            pattern="[a-z]{2,3}(-[A-Z]{2})?"
            value={locale}
            onChange={(event) => setLocale(event.target.value)}
          />
        </Field>
        {templates.length > 0 && (
          <Field label="Template" required error={issue('template')}>
            <select
              className="select"
              value={template}
              onChange={(event) => setTemplate(event.target.value)}
            >
              {templates.map((candidate) => (
                <option key={candidate.name} value={candidate.name}>
                  {candidate.label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {templates.length > 0 && (
        <p className="field__hint">
          {templates.find((candidate) => candidate.name === template)?.description}
        </p>
      )}
      {contentType.scopes.length > 1 && levels.length > 0 && (
        <>
          <Field label="Applies to" hint="Who this content belongs to">
            <select
              className="select"
              value={level}
              onChange={(event) => setLevel(event.target.value as typeof level)}
            >
              {levels.map((scope) => (
                <option key={scope} value={scope}>
                  {scope === 'organization'
                    ? 'Whole organization'
                    : scope === 'brand'
                      ? 'One brand'
                      : 'One location'}
                </option>
              ))}
            </select>
          </Field>
          {(level === 'brand' || level === 'location') && (
            <Field label="Brand" required={level === 'brand'}>
              <select
                className="select"
                required={level === 'brand'}
                value={brandId}
                onChange={(event) => {
                  setBrandId(event.target.value);
                  setLocationId('');
                }}
              >
                <option value="">{level === 'brand' ? 'Choose a brand…' : 'Any brand'}</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {level === 'location' && (
            <Field label="Location" required>
              <select
                className="select"
                required
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
              >
                <option value="">Choose a location…</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}
      <Button type="submit" disabled={busy || title.trim() === ''}>
        {busy ? 'Creating…' : `Create ${contentType.label.toLowerCase()}`}
      </Button>
    </form>
  );
}

function EntryList(props: { organization: OrganizationDto; contentType: ContentTypeDto }) {
  const api = useApi();
  const [locale, setLocale] = useState('');
  const [status, setStatus] = useState<PublicationStatus | ''>('');
  const { organization, contentType } = props;
  const load = useCallback(
    () =>
      api.content.entries.list(organization.id, {
        contentType: contentType.name,
        limit: 200,
        ...(locale !== '' && { locale }),
        ...(status !== '' && { status }),
      }),
    [api, organization.id, contentType.name, locale, status],
  );
  const { data, error, loading } = useAsync(load);

  return (
    <Card
      title={contentType.pluralLabel ?? contentType.label}
      flush
      actions={
        <div className="filters">
          <label className="filters__item">
            <span className="visually-hidden">Filter by locale</span>
            <input
              className="input input--compact"
              placeholder="Locale"
              aria-label="Filter by locale"
              value={locale}
              onChange={(event) => setLocale(event.target.value.trim())}
            />
          </label>
          <select
            className="select select--compact"
            aria-label="Filter by status"
            value={status}
            onChange={(event) => setStatus(event.target.value as PublicationStatus | '')}
          >
            <option value="">All statuses</option>
            {PUBLICATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {value.charAt(0).toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {error !== undefined && (
        <div className="card__body">
          <Alert tone="error">{describeError(error)}</Alert>
        </div>
      )}
      {loading && !data ? (
        <div className="card__body">
          <Loading />
        </div>
      ) : data?.data.length === 0 ? (
        <EmptyState title="No entries">
          {locale || status ? 'Nothing matches the filters.' : 'Create the first one.'}
        </EmptyState>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Locale</th>
              <th>Status</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {(data?.data ?? []).map((entry) => (
              <tr key={entry.id}>
                <td>
                  <Link to={`/content/${contentType.name}/${entry.id}`}>
                    <strong>{entry.title}</strong>
                  </Link>
                  {entry.slug && <div className="mono muted">/{entry.slug}</div>}
                </td>
                <td>{entry.locale}</td>
                <td>
                  <StatusBadge status={entry.status} changed={entry.hasUnpublishedChanges} />
                </td>
                <td className="muted">{formatDateTime(entry.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function ContentView(props: { organization: OrganizationDto; type: string | undefined }) {
  const { data: schema, error, loading } = useContentSchema();
  const { access } = useOrganizations();
  if (error !== undefined) return <Alert tone="error">{describeError(error)}</Alert>;
  if (loading || !schema) return <Loading />;
  if (props.type === undefined) return <ContentTypeList schema={schema} />;
  const contentType = schema.contentTypes.find((candidate) => candidate.name === props.type);
  if (!contentType) {
    return (
      <Card>
        <EmptyState title="Unknown content type">
          Go back to <Link to="/content">all content types</Link>.
        </EmptyState>
      </Card>
    );
  }
  return (
    <div className="grid grid--two" key={contentType.name}>
      <EntryList organization={props.organization} contentType={contentType} />
      <Card title={`New ${contentType.label.toLowerCase()}`}>
        {levelsWith(access, 'content:create', contentType.scopes).length > 0 ? (
          <CreateEntryForm
            organization={props.organization}
            schema={schema}
            contentType={contentType}
          />
        ) : (
          <p className="muted">Your role cannot create content here.</p>
        )}
      </Card>
    </div>
  );
}

export function ContentPage(props: { params: Record<string, string> }) {
  const type = props.params.type;
  return (
    <>
      <PageHeader
        title="Content"
        breadcrumb={type ? <Link to="/content">All content types</Link> : undefined}
        description={
          type
            ? 'Entries per locale. Open an entry to edit, preview and publish it.'
            : 'Pages, posts, events and settings, built from blocks defined on the server.'
        }
      />
      <RequireOrganization>
        {(organization) => (
          <RequirePermission permission="content:read">
            <ContentView organization={organization} type={type} />
          </RequirePermission>
        )}
      </RequireOrganization>
    </>
  );
}
