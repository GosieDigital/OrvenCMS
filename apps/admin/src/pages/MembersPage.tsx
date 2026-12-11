import {
  ROLES,
  type BrandDto,
  type LocationDto,
  type MemberDto,
  type OrganizationDto,
} from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { RequireOrganization } from '../components/Guards';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Loading,
  PageHeader,
} from '../components/ui';
import { describeError, problemIssues, useApi } from '../lib/api';
import { humanize } from '../lib/format';
import { useOrganizations } from '../lib/organization';
import { useSession } from '../lib/session';
import { useAsync } from '../lib/use-async';

const ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: 'Everything, including deleting the organization',
  admin: 'Everything except deleting the organization',
  manager: 'Manages a brand or location: content, dishes, members',
  editor: 'Edits content and dishes, cannot publish pages or manage members',
  viewer: 'Read-only access',
};

function scopeLabel(member: MemberDto, brands: BrandDto[], locations: LocationDto[]): string {
  const { scope } = member;
  if (scope.level === 'location') {
    const location = locations.find((candidate) => candidate.id === scope.locationId);
    return `Location: ${location?.name ?? scope.locationId ?? '?'}`;
  }
  if (scope.level === 'brand') {
    const brand = brands.find((candidate) => candidate.id === scope.brandId);
    return `Brand: ${brand?.name ?? scope.brandId ?? '?'}`;
  }
  return 'Whole organization';
}

function AddMemberForm(props: {
  organizationId: string;
  brands: BrandDto[];
  locations: LocationDto[];
  onAdded: () => void;
}) {
  const api = useApi();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>('editor');
  const [level, setLevel] = useState<'organization' | 'brand' | 'location'>('organization');
  const [brandId, setBrandId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    const location = props.locations.find((candidate) => candidate.id === locationId);
    try {
      const member = await api.members.add(props.organizationId, {
        email: email.trim(),
        role,
        ...(level === 'brand' && { brandId }),
        ...(level === 'location' && location && { brandId: location.brandId, locationId }),
        ...(displayName.trim() !== '' && { displayName: displayName.trim() }),
        ...(password !== '' && { password }),
      });
      setEmail('');
      setDisplayName('');
      setPassword('');
      setSuccess(`${member.email ?? 'The user'} is now ${member.role}.`);
      props.onAdded();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const issue = (name: string) =>
    problemIssues(error).find((candidate) => candidate.path[0] === name)?.message;

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      {success && <Alert tone="success">{success}</Alert>}
      <Field
        label="Email"
        required
        hint="Without a password: a person who is already a member of this organization (to give them another role)."
        error={issue('email')}
      >
        <input
          className="input"
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Field label="Role" hint={ROLE_DESCRIPTIONS[role]} error={issue('role')}>
        <select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
          {ROLES.map((candidate) => (
            <option key={candidate} value={candidate}>
              {humanize(candidate)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Scope" hint="Where the role applies">
        <select
          className="select"
          value={level}
          onChange={(event) => setLevel(event.target.value as typeof level)}
        >
          <option value="organization">Whole organization</option>
          <option value="brand" disabled={props.brands.length === 0}>
            One brand
          </option>
          <option value="location" disabled={props.locations.length === 0}>
            One location
          </option>
        </select>
      </Field>
      {level === 'brand' && (
        <Field label="Brand" required error={issue('brandId')}>
          <select
            className="select"
            required
            value={brandId}
            onChange={(event) => setBrandId(event.target.value)}
          >
            <option value="">Choose a brand…</option>
            {props.brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {level === 'location' && (
        <Field label="Location" required error={issue('locationId')}>
          <select
            className="select"
            required
            value={locationId}
            onChange={(event) => setLocationId(event.target.value)}
          >
            <option value="">Choose a location…</option>
            {props.locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <details className="disclosure">
        <summary>New user without an account?</summary>
        <p className="field__hint">
          On self-hosted installations you can create a new account here. Share the initial password
          securely; the user should change it after signing in. Existing accounts of other
          organizations cannot be added by email: the installation operator provisions them.
        </p>
        <Field label="Display name" error={issue('displayName')}>
          <input
            className="input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </Field>
        <Field label="Initial password" hint="At least 12 characters" error={issue('password')}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </details>
      <Button type="submit" disabled={busy || email.trim() === ''}>
        {busy ? 'Adding…' : 'Add member'}
      </Button>
    </form>
  );
}

function MembersView(props: { organization: OrganizationDto }) {
  const api = useApi();
  const session = useSession();
  const { can, canAt } = useOrganizations();
  const id = props.organization.id;
  const load = useCallback(async () => {
    const [members, brands, locations] = await Promise.all([
      api.members.list(id),
      api.brands.list(id, { limit: 200 }),
      api.locations.list(id, { limit: 200 }),
    ]);
    return { members: members.data, brands: brands.data, locations: locations.data };
  }, [api, id]);
  const { data, error, loading, reload } = useAsync(load);
  const [actionError, setActionError] = useState<unknown>(null);
  const manage = can('member:manage');

  const revoke = async (member: MemberDto) => {
    if (
      !globalThis.confirm(`Remove the ${member.role} role of ${member.email ?? member.userId}?`)
    ) {
      return;
    }
    setActionError(null);
    try {
      await api.members.revoke(id, member.id);
      reload();
    } catch (caught) {
      setActionError(caught);
    }
  };

  return (
    <div className="grid grid--two">
      <div className="grid">
        {error !== undefined && <Alert tone="error">{describeError(error)}</Alert>}
        {actionError !== null && <Alert tone="error">{describeError(actionError)}</Alert>}
        <Card title="Members" flush>
          {loading && !data ? (
            <div className="card__body">
              <Loading />
            </div>
          ) : data?.members.length === 0 ? (
            <EmptyState title="No members" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Scope</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.members ?? []).map((member) => (
                  <tr key={member.id}>
                    <td>
                      <strong>{member.displayName ?? member.email ?? member.userId}</strong>
                      {member.email && <div className="muted">{member.email}</div>}
                      {member.userId === session.user.id && <Badge tone="accent">You</Badge>}
                    </td>
                    <td>{humanize(member.role)}</td>
                    <td className="muted">
                      {scopeLabel(member, data?.brands ?? [], data?.locations ?? [])}
                    </td>
                    <td>
                      <Button
                        variant="secondary"
                        size="small"
                        disabled={
                          !canAt('member:manage', {
                            brandId: member.scope.brandId ?? null,
                            locationId: member.scope.locationId ?? null,
                          })
                        }
                        aria-label={`Revoke ${member.role} role of ${member.email ?? member.userId}`}
                        onClick={() => void revoke(member)}
                      >
                        Revoke
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card title="Add member">
        {manage ? (
          <AddMemberForm
            organizationId={id}
            brands={data?.brands ?? []}
            locations={data?.locations ?? []}
            onAdded={reload}
          />
        ) : (
          <p className="muted">Your role cannot manage members.</p>
        )}
      </Card>
    </div>
  );
}

export function MembersPage() {
  return (
    <>
      <PageHeader
        title="Members"
        description="Who can access this organization, with which role and where."
      />
      <RequireOrganization>
        {(organization) => <MembersView organization={organization} />}
      </RequireOrganization>
    </>
  );
}
