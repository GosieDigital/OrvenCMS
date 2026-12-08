import type { OrganizationDto } from '@orven/sdk';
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
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

/** Loads the caller's organizations and tracks the one being edited. */
export function OrganizationProvider(props: { children: ReactNode }) {
  const api = useApi();
  const { token, organizationId } = useSettings();
  const load = useCallback(async () => (await api.organizations.list()).data, [api]);
  const { data, error, loading, reload } = useAsync(token ? load : null);

  const value = useMemo<OrganizationContextValue>(() => {
    const organizations = data ?? [];
    const current =
      organizations.find((organization) => organization.id === organizationId) ??
      organizations[0] ??
      null;
    return {
      organizations,
      current,
      loading,
      error,
      select: (id) => {
        updateSettings({ organizationId: id });
      },
      reload,
    };
  }, [data, organizationId, loading, error, reload]);

  return <OrganizationContext value={value}>{props.children}</OrganizationContext>;
}

export function useOrganizations(): OrganizationContextValue {
  const value = use(OrganizationContext);
  if (!value) throw new Error('useOrganizations must be used inside <OrganizationProvider>');
  return value;
}
