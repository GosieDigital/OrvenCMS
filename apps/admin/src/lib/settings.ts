import { useSyncExternalStore } from 'react';

/**
 * Connection preferences persisted in localStorage. The admin never stores
 * credentials or business data locally: authentication is an HttpOnly session
 * cookie set by the server, and only the API location and the open
 * organization are remembered here.
 */
export interface AdminSettings {
  /** Base URL of the API. "" = same origin (production), "/api" = Vite dev proxy. */
  apiUrl: string;
  organizationId: string | null;
}

const STORAGE_KEY = 'orven.admin.settings.v2';
/** Earlier versions stored a pasted bearer token here; it is removed on load. */
const LEGACY_STORAGE_KEY = 'orven.admin.settings';

export function defaultApiUrl(): string {
  const configured = import.meta.env.VITE_ORVEN_API_URL as string | undefined;
  if (configured !== undefined) return configured;
  return import.meta.env.DEV ? '/api' : '';
}

const DEFAULTS: AdminSettings = { apiUrl: defaultApiUrl(), organizationId: null };

const listeners = new Set<() => void>();
let current: AdminSettings = read();

function storage(): Storage | undefined {
  return (globalThis as { localStorage?: Storage }).localStorage;
}

function read(): AdminSettings {
  try {
    storage()?.removeItem(LEGACY_STORAGE_KEY);
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<AdminSettings>;
    return {
      apiUrl: typeof parsed.apiUrl === 'string' ? parsed.apiUrl : DEFAULTS.apiUrl,
      organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId : null,
    };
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
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage may be unavailable (private mode); settings then last for this tab only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSettings(): AdminSettings {
  return useSyncExternalStore(subscribe, getSettings);
}
