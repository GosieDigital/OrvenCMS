import { Outlet, createFileRoute, isRedirect, redirect, useRouter } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/shell/app-sidebar';
import { AppHeader } from '@/components/shell/app-header';
import { GlobalHotkeys } from '@/components/shell/global-hotkeys';
import { CommandPalette, CommandPaletteProvider } from '@/components/shell/command-palette';
import { ShortcutsDialog, ShortcutsDialogProvider } from '@/components/shell/shortcuts-dialog';
import { shellQuery } from '@/lib/queries';
import { withReturnPath } from '@/lib/session-redirect';
import { safeRedirect } from '@/lib/orven';
import { subscribeSession } from '@/lib/session-channel';
import { recoverSession } from '@/lib/session-recovery';
import { clearTabContext, getTabContext, pinTabContext } from '@/lib/tab-context';
import type { ShellData } from '@/lib/types';

/**
 * Connected mode: the tab keeps the organization and user it first rendered, whatever other tabs
 * do to the shared cookies (docs/ADR-0003-PER-TAB-CONTEXT.md). Pinned as soon as the shell is
 * known, before any page query runs. Only browser tabs pin; demo mode has a single workspace
 * cookie and no accounts.
 */
function pinShell(shell: ShellData) {
  if (shell.mode === 'connected') {
    pinTabContext({ organizationId: shell.workspace.id, userId: shell.user.id });
  }
}

/**
 * Each mode reaches only its own pages. The mode comes from the server (shell query), and the
 * server functions enforce it again, so this is navigation convenience, not the security
 * boundary: demo routes map to their connected counterparts and back.
 */
const DEMO_TO_CONNECTED: [
  RegExp,
  '/orven/content/new' | '/orven/content' | '/orven/media' | '/',
][] = [
  [/^\/content\/new\/?$/, '/orven/content/new'],
  [/^\/content(\/.*)?$/, '/orven/content'],
  [/^\/media\/?$/, '/orven/media'],
  [/^\/(collections|categories|tags|authors|users|activity)(\/.*)?$/, '/'],
];
const CONNECTED_TO_DEMO: [RegExp, '/content/new' | '/content' | '/media' | '/'][] = [
  [/^\/orven\/content\/new\/?$/, '/content/new'],
  [/^\/orven\/content(\/.*)?$/, '/content'],
  [/^\/orven\/media\/?$/, '/media'],
  [/^\/orven(\/.*)?$/, '/'],
];

/** Pathless layout: the editorial shell (sidebar, header, palette) around every workspace page. */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    // Connected mode without a valid session: the shell's server function throws a redirect to
    // the sign-in page; remember where the visitor wanted to go.
    const shell = await context.queryClient.ensureQueryData(shellQuery).catch((error: unknown) => {
      throw isRedirect(error) ? withReturnPath(error, location.href) : error;
    });
    pinShell(shell);
    const map = shell.mode === 'connected' ? DEMO_TO_CONNECTED : CONNECTED_TO_DEMO;
    const target = map.find(([pattern]) => pattern.test(location.pathname))?.[1];
    if (target) throw redirect({ to: target, replace: true });
    return { shell, workspaceId: shell.workspace.id, mode: shell.mode };
  },
  component: AppLayout,
});

function AppLayout() {
  const { data: shell } = useSuspenseQuery(shellQuery);
  // After SSR the client's beforeLoad does not run for the first page: pin on the first render.
  pinShell(shell);
  return (
    <CommandPaletteProvider>
      <ShortcutsDialogProvider>
        <SidebarProvider defaultOpen={shell.sidebarOpen}>
          <a
            href="#main"
            className="sr-only z-50 bg-background px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
          >
            Skip to content
          </a>
          <AppSidebar shell={shell} />
          <SidebarInset className="min-w-0">
            <AppHeader shell={shell} />
            <main id="main" className="min-w-0 flex-1" tabIndex={-1}>
              <Outlet />
            </main>
          </SidebarInset>
          <GlobalHotkeys />
          <CommandPalette workspaceId={shell.workspace.id} mode={shell.mode} />
          <ShortcutsDialog />
          {shell.mode === 'connected' ? <SessionSync /> : null}
        </SidebarProvider>
      </ShortcutsDialogProvider>
    </CommandPaletteProvider>
  );
}

/**
 * Reacts to sign-ins and sign-outs in other tabs (`src/lib/session-channel.ts`). Another account
 * signed in: this tab's content belongs to the previous user, so it goes to `/session-changed`
 * and drops its cache, without waiting for an editor's unsaved-changes prompt: nothing in it may
 * be saved as the new user. Signed out: an editor with unsaved changes keeps them and asks the
 * same user to sign in again (the re-sign-in dialog, `recoverSession`); otherwise the tab goes
 * to the sign-in page with this page as the return path. When no message arrives (an older
 * browser, a closed channel), the server refuses this tab's next request instead.
 */
function SessionSync() {
  const router = useRouter();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      subscribeSession((message) => {
        const tab = getTabContext();
        if (!tab) return;
        if (message.type === 'signed-in' && message.userId === tab.userId) return;
        // Same user, unsaved work: the editor takes over. The tab keeps its context, so the
        // re-sign-in is checked against the user this tab shows.
        if (message.type === 'signed-out' && recoverSession('signed-out')) return;
        clearTabContext();
        const target =
          message.type === 'signed-in'
            ? ({ to: '/session-changed', search: { reason: 'account' } } as const)
            : ({
                to: '/sign-in',
                search: {
                  reason: 'signed-out',
                  redirect: safeRedirect(router.state.location.href),
                },
              } as const);
        void router.navigate({ ...target, replace: true, ignoreBlocker: true }).finally(() => {
          queryClient.clear();
        });
      }),
    [router, queryClient],
  );
  return null;
}
