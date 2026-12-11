import type { OrganizationDto } from '@orven/sdk';
import type { ReactNode } from 'react';
import { describeError } from '../lib/api';
import { useOrganizations } from '../lib/organization';
import { Alert, Card, EmptyState, Link, Loading } from './ui';

/** Renders children only when an organization is selected. */
export function RequireOrganization(props: {
  children: (organization: OrganizationDto) => ReactNode;
}) {
  const { current, loading, error } = useOrganizations();
  if (error) return <Alert tone="error">{describeError(error)}</Alert>;
  if (loading && !current) return <Loading />;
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

/**
 * Shows a notice instead of the children when the server did not grant
 * `permission`. This only adapts the UI; the server enforces access.
 */
export function RequirePermission(props: { permission: string; children: ReactNode }) {
  const { can, access } = useOrganizations();
  if (access === undefined) return <Loading label="Checking access…" />;
  if (!can(props.permission)) {
    return (
      <Card>
        <EmptyState title="No access">
          Your role in this organization does not include this area ({props.permission}).
        </EmptyState>
      </Card>
    );
  }
  return <>{props.children}</>;
}
