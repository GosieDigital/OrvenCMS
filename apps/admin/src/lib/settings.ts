import { useSyncExternalStore } from 'react';

/**
 * Connection settings persisted in localStorage. The admin never stores
 * business data locally – only how to reach the API and which tenant is open.
 */
export interface AdminSettings {
  apiUrl: string;
  token: string;
  organizationId: string | null;
}

const STORAGE_KEY = 'orven.admin.settings';
const DEFAULTS: AdminSettings = {
  apiUrl: (import.meta.env.VITE_ORVEN_API_URL as string | undefined) ?? '/api',
  token: '',
  organizationId: null,
};

const listeners = new Set<() => void>();
let current: AdminSettings = read();

function read(): AdminSettings {
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<AdminSettings>) };
  } catch (error) {
    // Corrupt or inaccessible storage: start from defaults, but make it visible.
    // eslint-disable-next-line no-console -- browser-only diagnostic; settings are non-critical
    console.warn('Ignoring unreadable admin settings', error);
    return DEFAULTS;
  }
}

export function getSettings(): AdminSettings {
  return current;
}

export function updateSettings(patch: Partial<AdminSettings>): void {
  current = { ...current, ...patch };
  globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSettings(): AdminSettings {
  return useSyncExternalStore(subscribe, getSettings);
}
