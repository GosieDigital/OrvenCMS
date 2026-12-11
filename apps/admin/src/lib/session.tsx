import { OrvenApiError, type SessionDto, type SetupInput, type SetupStatus } from '@orven/sdk';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { onSessionExpired, useApi } from './api';

/**
 * Authentication state of the admin. The server is the only authority: the
 * session comes from `GET /v1/auth/session` (HttpOnly cookie), and any 401 on
 * an authenticated request sends the user back to the sign-in page.
 */
export type AuthState =
  | { status: 'loading' }
  | { status: 'unreachable'; error: unknown }
  | { status: 'setup'; setup: SetupStatus }
  | { status: 'signed-out'; setup: SetupStatus; notice: string | null }
  | { status: 'signed-in'; setup: SetupStatus; session: SessionDto };

export interface AuthContextValue {
  state: AuthState;
  login: (email: string, password: string) => Promise<void>;
  completeSetup: (input: SetupInput) => Promise<void>;
  logout: () => Promise<void>;
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const SESSION_EXPIRED_NOTICE = 'Your session has expired. Please sign in again.';

export function AuthProvider(props: { children: ReactNode }) {
  const api = useApi();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async (): Promise<AuthState> => {
      const setup = await api.setup.status();
      if (setup.setupAvailable) return { status: 'setup', setup };
      try {
        return { status: 'signed-in', setup, session: await api.auth.session() };
      } catch (error) {
        if (error instanceof OrvenApiError && error.status === 401) {
          return { status: 'signed-out', setup, notice: null };
        }
        throw error;
      }
    };
    load().then(
      (next) => {
        if (active) setState(next);
      },
      (error: unknown) => {
        if (active) setState({ status: 'unreachable', error });
      },
    );
    return () => {
      active = false;
    };
  }, [api, attempt]);

  useEffect(
    () =>
      onSessionExpired(() => {
        api.setCsrfToken(undefined);
        setState((current) =>
          current.status === 'signed-in'
            ? { status: 'signed-out', setup: current.setup, notice: SESSION_EXPIRED_NOTICE }
            : current,
        );
      }),
    [api],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await api.auth.login({ email, password });
      const setup = await api.setup.status();
      setState({ status: 'signed-in', setup, session });
    },
    [api],
  );

  const completeSetup = useCallback(
    async (input: SetupInput) => {
      const session = await api.setup.complete(input);
      const setup = await api.setup.status();
      setState({ status: 'signed-in', setup, session });
    },
    [api],
  );

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // The session may already be gone; signing out locally is still correct.
    }
    setState((current) =>
      'setup' in current
        ? { status: 'signed-out', setup: current.setup, notice: 'You have been signed out.' }
        : current,
    );
  }, [api]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, login, completeSetup, logout, retry }),
    [state, login, completeSetup, logout, retry],
  );
  return <AuthContext value={value}>{props.children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const value = use(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** The signed-in session; only call below the protected route boundary. */
export function useSession(): SessionDto {
  const { state } = useAuth();
  if (state.status !== 'signed-in') throw new Error('useSession requires a signed-in user');
  return state.session;
}
