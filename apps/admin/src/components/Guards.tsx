import type { OrganizationDto } from '@orven/sdk';
import type { ReactNode } from 'react';
import { describeError } from '../lib/api';
import { useOrganizations } from '../lib/organization';
import { useSettings } from '../lib/settings';
import { Alert, Card, EmptyState, Link } from './ui';

/** Renders children only when connected and an organization is selected. */
export function RequireOrganization(props: {
  children: (organization: OrganizationDto) => ReactNode;
}) {
  const { token } = useSettings();
  const { current, loading, error } = useOrganizations();
  if (!token) {
    return (
      <Card>
        <EmptyState title="Not connected">
          Add an access token in <Link to="/settings">Settings</Link> to load your data.
        </EmptyState>
      </Card>
    );
  }
  if (error) return <Alert tone="error">{describeError(error)}</Alert>;
  if (loading && !current) return <p className="muted">Loading…</p>;
  if (!current) {
    return (
      <Card>
        <EmptyState title="No organization yet">
          Create your first organization on the <Link to="/organizations">Organizations</Link> page.
        </EmptyState>
      </Card>
    );
  }
  return <>{props.children(current)}</>;
}
