import type { AccessDto, OrganizationDto } from '@orven/sdk';
import { createContext, use, useCallback, useMemo, type ReactNode } from 'react';
import { permissionsAnywhere, permissionsFor, type ResourceLocation } from './access';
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
  /** Why loading `access` failed, if it did (ADM-05); `reloadAccess` retries. */
  accessError: unknown;
  reloadAccess: () => void;
  /**
   * Whether the caller holds `permission` somewhere in the current
   * organization (at the organization, a brand or a location). Decides which
   * areas the admin shows. Only adapts the UI; the server checks every request.
   */
  can: (permission: string) => boolean;
  /**
   * Whether the caller holds `permission` for a resource at the given brand
   * or location (organization-wide when both are empty), as reported by the
   * server (ADM-01). Use it for actions on a specific resource.
   */
  canAt: (permission: string, resource?: ResourceLocation) => boolean;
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
  const { data: access, error: accessError, reload: reloadAccess } = useAsync(loadAccess);

  const value = useMemo<OrganizationContextValue>(() => {
    // Ignore access that belongs to the previously selected organization.
    const currentAccess = access?.organizationId === currentId ? access : undefined;
    const anywhere = permissionsAnywhere(currentAccess);
    return {
      organizations,
      current,
      loading,
      error,
      select: (id) => {
        updateSettings({ organizationId: id });
      },
      reload,
      access: currentAccess,
      accessError,
      reloadAccess,
      can: (permission) => anywhere.has(permission),
      canAt: (permission, resource) => permissionsFor(currentAccess, resource).has(permission),
    };
  }, [
    organizations,
    current,
    currentId,
    loading,
    error,
    reload,
    access,
    accessError,
    reloadAccess,
  ]);

  return <OrganizationContext value={value}>{props.children}</OrganizationContext>;
}

export function useOrganizations(): OrganizationContextValue {
  const value = use(OrganizationContext);
  if (!value) throw new Error('useOrganizations must be used inside <OrganizationProvider>');
  return value;
}
