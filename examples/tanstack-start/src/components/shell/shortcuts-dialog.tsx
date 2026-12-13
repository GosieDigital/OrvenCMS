import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useAppHotkeyList } from '@tanstack/react-hotkeys';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { HotkeyKeys, resolveBinding } from '@/components/app/hotkey-kbd';

interface ShortcutsContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
}
const ShortcutsContext = createContext<ShortcutsContextValue | null>(null);

export function ShortcutsDialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <ShortcutsContext.Provider value={value}>{children}</ShortcutsContext.Provider>;
}

export function useShortcutsDialog(): ShortcutsContextValue {
  const value = useContext(ShortcutsContext);
  if (!value) throw new Error('useShortcutsDialog must be used inside <ShortcutsDialogProvider>.');
  return value;
}

/** Cheat sheet generated from the app hotkey catalog, including the reader's rebindings. */
export function ShortcutsDialog() {
  const { open, setOpen } = useShortcutsDialog();
  const list = useAppHotkeyList();
  const groups = new Map<string, typeof list>();
  for (const item of list) {
    const group = item.appHotkey.meta?.group ?? 'Other';
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Single-key and sequence shortcuts pause while you type in a field. Change them in{' '}
            <Link
              to="/settings"
              hash="shortcuts"
              className="underline"
              onClick={() => setOpen(false)}
            >
              Settings
            </Link>
            .
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          {[...groups].map(([group, items]) => (
            <section key={group}>
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">{group}</h3>
              <dl className="divide-y divide-border">
                {items.map((item) => {
                  const binding = resolveBinding(item.appHotkey.hotkey);
                  return (
                    <div
                      key={item.appHotkey.id}
                      className="flex items-center justify-between gap-4 py-1.5"
                    >
                      <dt className="text-sm">
                        {item.appHotkey.meta?.name}
                        {item.isCustom ? (
                          <span className="ml-2 text-xs text-muted-foreground">(custom)</span>
                        ) : null}
                      </dt>
                      <dd>
                        {binding ? (
                          <HotkeyKeys hotkey={binding} />
                        ) : (
                          <span className="text-xs text-muted-foreground">Unassigned</span>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
