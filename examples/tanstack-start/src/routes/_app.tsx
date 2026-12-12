import { Outlet, createFileRoute, isRedirect, redirect } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/shell/app-sidebar';
import { AppHeader } from '@/components/shell/app-header';
import { GlobalHotkeys } from '@/components/shell/global-hotkeys';
import { CommandPalette, CommandPaletteProvider } from '@/components/shell/command-palette';
import { ShortcutsDialog, ShortcutsDialogProvider } from '@/components/shell/shortcuts-dialog';
import { shellQuery } from '@/lib/queries';
import { withReturnPath } from '@/lib/session-redirect';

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
    const map = shell.mode === 'connected' ? DEMO_TO_CONNECTED : CONNECTED_TO_DEMO;
    const target = map.find(([pattern]) => pattern.test(location.pathname))?.[1];
    if (target) throw redirect({ to: target, replace: true });
    return { shell, workspaceId: shell.workspace.id, mode: shell.mode };
  },
  component: AppLayout,
});

function AppLayout() {
  const { data: shell } = useSuspenseQuery(shellQuery);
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
        </SidebarProvider>
      </ShortcutsDialogProvider>
    </CommandPaletteProvider>
  );
}
