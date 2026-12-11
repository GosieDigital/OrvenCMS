import type { AccessDto, OrganizationDto } from '@orven/sdk';
import { createContext, use, useCallback, useMemo, type ReactNode } from 'react';
import { useApi } from './api';
import { updateSettings, useSettings } from './settings';
import { useAsync } from './use-async';

interface OrganizationContextValue {
  organizations: OrganizationDto[];
  current: OrganizationDto | null;
  loading: boolean;
  error: unknown;
  select: (organizationId: string) => void;
  reload: () => void;
  /** Effective access in the current organization, as computed by the server. */
  access: AccessDto | undefined;
  /**
   * Whether the server reported `permission` for the current organization.
   * Only used to adapt the UI (hide or disable actions); the server checks
   * every request again.
   */
  can: (permission: string) => boolean;
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

/** Loads the caller's organizations, tracks the open one and its server-side access. */
export function OrganizationProvider(props: { children: ReactNode }) {
  const api = useApi();
  const { organizationId } = useSettings();
  const load = useCallback(async () => (await api.organizations.list()).data, [api]);
  const { data, error, loading, reload } = useAsync(load);

  const organizations = useMemo(() => data ?? [], [data]);
  const current =
    organizations.find((organization) => organization.id === organizationId) ??
    organizations[0] ??
    null;
  const currentId = current?.id ?? null;
  const loadAccess = useCallback(
    () => (currentId ? api.access(currentId) : Promise.resolve(undefined)),
    [api, currentId],
  );
  const { data: access } = useAsync(loadAccess);

  const value = useMemo<OrganizationContextValue>(() => {
    const permissions = new Set(access?.organizationId === currentId ? access.permissions : []);
    return {
      organizations,
      current,
      loading,
      error,
      select: (id) => {
        updateSettings({ organizationId: id });
      },
      reload,
      access,
      can: (permission) => permissions.has(permission),
    };
  }, [organizations, current, currentId, loading, error, reload, access]);

  return <OrganizationContext value={value}>{props.children}</OrganizationContext>;
}

export function useOrganizations(): OrganizationContextValue {
  const value = use(OrganizationContext);
  if (!value) throw new Error('useOrganizations must be used inside <OrganizationProvider>');
  return value;
}
