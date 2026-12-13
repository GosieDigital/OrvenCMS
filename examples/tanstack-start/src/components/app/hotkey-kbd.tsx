import { useAppHotkeys, useFormatForDisplay } from '@tanstack/react-hotkeys';
import type { AppHotkeyId, Hotkey } from '@tanstack/react-hotkeys';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

/** The keys of one hotkey, formatted for the reader's platform (⌘ on macOS, Ctrl elsewhere). */
export function HotkeyKeys({ hotkey, className }: { hotkey: Hotkey; className?: string }) {
  const format = useFormatForDisplay();
  const steps: readonly string[] = Array.isArray(hotkey) ? hotkey : [hotkey as string];
  return (
    <KbdGroup className={cn('font-mono', className)}>
      {steps.map((step, index) => (
        <Kbd key={index} className="rounded-sm font-mono">
          {format(step as Hotkey)}
        </Kbd>
      ))}
    </KbdGroup>
  );
}

/** The current binding of an app hotkey, following any custom rebinding from Settings. */
export function AppHotkeyKbd({ id, className }: { id: AppHotkeyId; className?: string }) {
  const appHotkey = useAppHotkeys()[id];
  const binding = resolveBinding(appHotkey.hotkey);
  if (!binding) return null;
  return <HotkeyKeys hotkey={binding} className={className} />;
}

/** The primary binding of an app hotkey for display (the `default` entry of platform maps). */
export function resolveBinding(binding: unknown): Hotkey | null {
  if (binding === null || binding === undefined) return null;
  if (typeof binding === 'string' || Array.isArray(binding)) return binding as Hotkey;
  if (typeof binding === 'object' && 'default' in binding) {
    return resolveBinding(binding.default);
  }
  return null;
}
