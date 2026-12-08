import { useCallback, useEffect, useState } from 'react';

type AsyncState<T> =
  | { status: 'success'; data: T; source: unknown }
  | { status: 'error'; error: unknown; source: unknown }
  | { status: 'idle'; source: unknown };

export interface AsyncResult<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs `load` whenever it changes (wrap it in useCallback) and on `reload()`.
 * Results of superseded requests are discarded.
 */
export function useAsync<T>(load: (() => Promise<T>) | null): AsyncResult<T> {
  const [state, setState] = useState<AsyncState<T>>({ status: 'idle', source: null });
  const [version, setVersion] = useState(0);
  const [settledVersion, setSettledVersion] = useState(0);

  useEffect(() => {
    if (!load) return undefined;
    let active = true;
    load().then(
      (data) => {
        if (!active) return;
        setState({ status: 'success', data, source: load });
        setSettledVersion(version);
      },
      (error: unknown) => {
        if (!active) return;
        setState({ status: 'error', error, source: load });
        setSettledVersion(version);
      },
    );
    return () => {
      active = false;
    };
  }, [load, version]);

  const reload = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);
  const current = state.source === load;
  return {
    data: current && state.status === 'success' ? state.data : undefined,
    error: current && state.status === 'error' ? state.error : undefined,
    loading: load !== null && (!current || settledVersion !== version),
    reload,
  };
}
