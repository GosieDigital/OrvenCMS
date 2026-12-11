import type { ContentSchemaDto, OrvenClient } from '@orven/sdk';
import { useCallback } from 'react';
import { useApi } from './api';
import { useAsync, type AsyncResult } from './use-async';

/** The schema registry description changes only on deploys; cache it per client. */
const schemaCache = new WeakMap<OrvenClient, Promise<ContentSchemaDto>>();

export function loadSchema(api: OrvenClient): Promise<ContentSchemaDto> {
  let pending = schemaCache.get(api);
  if (!pending) {
    pending = api.content.schema();
    pending.catch(() => schemaCache.delete(api));
    schemaCache.set(api, pending);
  }
  return pending;
}

export function useContentSchema(): AsyncResult<ContentSchemaDto> {
  const api = useApi();
  const load = useCallback(() => loadSchema(api), [api]);
  return useAsync(load);
}

export interface ReferenceOption {
  id: string;
  label: string;
  detail?: string;
}

/** Options for relationship pickers, loaded from the real API (tenant-scoped on the server). */
export function useReferenceOptions(
  organizationId: string,
  target: string,
  contentTypes: readonly string[] | undefined,
): AsyncResult<ReferenceOption[]> {
  const api = useApi();
  const typesKey = (contentTypes ?? []).join(',');
  const load = useCallback(async (): Promise<ReferenceOption[]> => {
    switch (target) {
      case 'dish': {
        const page = await api.dishes.list(organizationId, { limit: 200 });
        return page.data.map((dish) => ({
          id: dish.id,
          label: dish.name,
          detail: dish.status === 'published' ? undefined : `${dish.status} – not delivered`,
        }));
      }
      case 'location': {
        const page = await api.locations.list(organizationId, { limit: 200 });
        return page.data.map((location) => ({
          id: location.id,
          label: location.name,
          detail: location.address.city,
        }));
      }
      case 'brand': {
        const page = await api.brands.list(organizationId, { limit: 200 });
        return page.data.map((brand) => ({ id: brand.id, label: brand.name }));
      }
      case 'entry': {
        const types = typesKey === '' ? [] : typesKey.split(',');
        const pages = await Promise.all(
          types.map((contentType) =>
            api.content.entries.list(organizationId, { contentType, limit: 200 }),
          ),
        );
        return pages.flatMap((page) =>
          page.data.map((entry) => ({
            id: entry.id,
            label: entry.title,
            detail: `${entry.contentType} · ${entry.locale}`,
          })),
        );
      }
      default:
        return [];
    }
  }, [api, organizationId, target, typesKey]);
  return useAsync(load);
}
