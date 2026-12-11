import { Outlet, createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/shell/app-sidebar';
import { AppHeader } from '@/components/shell/app-header';
import { GlobalHotkeys } from '@/components/shell/global-hotkeys';
import { CommandPalette, CommandPaletteProvider } from '@/components/shell/command-palette';
import { ShortcutsDialog, ShortcutsDialogProvider } from '@/components/shell/shortcuts-dialog';
import { shellQuery } from '@/lib/queries';

/** Pathless layout: the editorial shell (sidebar, header, palette) around every workspace page. */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context }) => {
    const shell = await context.queryClient.ensureQueryData(shellQuery);
    return { shell, workspaceId: shell.workspace.id };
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
          <CommandPalette workspaceId={shell.workspace.id} />
          <ShortcutsDialog />
        </SidebarProvider>
      </ShortcutsDialogProvider>
    </CommandPaletteProvider>
  );
}
