import { createOrvenClient, OrvenApiError, type OrvenClient } from '@orven/sdk';
import { useMemo } from 'react';
import { useSettings } from './settings';

/** The single place the admin talks to the server: the typed SDK. */
export function useApi(): OrvenClient {
  const { apiUrl, token } = useSettings();
  return useMemo(() => createOrvenClient({ baseUrl: apiUrl, token }), [apiUrl, token]);
}

export function describeError(error: unknown): string {
  if (error instanceof OrvenApiError) {
    const issues =
      error.problem?.issues?.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];
    return [error.message, ...issues].join(' · ');
  }
  if (error instanceof Error) return error.message;
  return 'Unexpected error';
}
