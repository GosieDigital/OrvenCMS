import { useRouteContext } from '@tanstack/react-router';

const NONE: readonly string[] = [];

/**
 * The permissions OrvenCMS reports for the token in the active organization (`access()`,
 * loaded on the server with the shell). Used to hide actions the API would refuse; the API
 * still checks every request, so this is a convenience, not a security boundary.
 */
export function useOrvenPermissions(): ReadonlySet<string> {
  const permissions = useRouteContext({
    from: '/_app',
    select: (context) => context.shell.connection?.permissions ?? NONE,
  });
  return new Set(permissions);
}
