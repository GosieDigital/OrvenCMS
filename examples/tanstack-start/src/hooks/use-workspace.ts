import { useRouteContext } from '@tanstack/react-router';

/** The active workspace id, resolved on the server by the `/_app` layout's beforeLoad. */
export function useWorkspaceId(): string {
  return useRouteContext({ from: '/_app', select: (context) => context.workspaceId });
}
