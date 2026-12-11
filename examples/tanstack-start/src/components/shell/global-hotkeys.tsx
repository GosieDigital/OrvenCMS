import { useNavigate } from '@tanstack/react-router';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useSidebar } from '@/components/ui/sidebar';
import { appHotkeys } from '@/integrations/hotkeys';
import { useCommandPalette } from './command-palette';
import { useShortcutsDialog } from './shortcuts-dialog';
import { runNewActionOverride } from './new-action';

/**
 * Global shortcuts that belong to the shell. Page-level shortcuts (Mod+S in the editor, "/" in
 * lists) are registered by the pages that own them, so they only exist while that page does.
 *
 * Defaults from TanStack Hotkeys keep them context-aware: single keys and sequences are ignored
 * while focus is in a text field; Mod chords still work there.
 */
export function GlobalHotkeys() {
  const navigate = useNavigate();
  const palette = useCommandPalette();
  const shortcuts = useShortcutsDialog();
  const { toggleSidebar } = useSidebar();

  useHotkey(appHotkeys['palette.open'], () => palette.setOpen(!palette.open));
  useHotkey(appHotkeys['help.shortcuts'], () => shortcuts.setOpen(true));
  useHotkey(appHotkeys['sidebar.toggle'], () => toggleSidebar());
  useHotkey(appHotkeys['content.new'], () => {
    if (!runNewActionOverride()) void navigate({ to: '/content/new' });
  });
  useHotkey(appHotkeys['nav.dashboard'], () => void navigate({ to: '/' }));
  useHotkey(appHotkeys['nav.content'], () => void navigate({ to: '/content' }));
  useHotkey(appHotkeys['nav.media'], () => void navigate({ to: '/media' }));
  useHotkey(appHotkeys['nav.settings'], () => void navigate({ to: '/settings' }));

  return null;
}
