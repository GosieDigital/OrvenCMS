import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useAppHotkeyList } from '@tanstack/react-hotkeys';
import { FileTextIcon, ImageIcon, LayersIcon, PenLineIcon, ZapIcon } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Command,
} from '@/components/ui/command';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { HotkeyKeys, resolveBinding } from '@/components/app/hotkey-kbd';
import { StatusBadge } from '@/components/app/status-badge';
import { searchQuery } from '@/lib/queries';
import { searchTerms } from '@/lib/search-terms';
import type { SearchHit, ShellData } from '@/lib/types';
import { navGroups } from './nav';

interface PaletteContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const PaletteContext = createContext<PaletteContextValue | null>(null);

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <PaletteContext.Provider value={value}>{children}</PaletteContext.Provider>;
}

export function useCommandPalette(): PaletteContextValue {
  const value = useContext(PaletteContext);
  if (!value) throw new Error('useCommandPalette must be used inside <CommandPaletteProvider>.');
  return value;
}

const HIT_ICONS: Record<SearchHit['kind'], typeof FileTextIcon> = {
  content: FileTextIcon,
  media: ImageIcon,
  collection: LayersIcon,
  author: PenLineIcon,
};

const HIT_GROUPS: { kind: SearchHit['kind']; heading: string }[] = [
  { kind: 'content', heading: 'Entries' },
  { kind: 'collection', heading: 'Collections' },
  { kind: 'media', heading: 'Media' },
  { kind: 'author', heading: 'Authors' },
];

/**
 * The command palette (Mod+K). Three sources:
 * - navigation, from the sidebar map;
 * - commands, read live from TanStack Hotkeys: every app hotkey with an active registration is
 *   listed with its current binding and runs through `registration.trigger()`, so the palette
 *   and the keyboard can never disagree;
 * - workspace search, a server function queried once typing pauses (Pacer debounce, 200 ms).
 */
export function CommandPalette({
  workspaceId,
  mode,
}: {
  workspaceId: string;
  mode: ShellData['mode'];
}) {
  const { open, setOpen } = useCommandPalette();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [debouncedQuery, debouncer] = useDebouncedValue(
    query,
    { wait: 200, key: 'palette-search' },
    (state) => ({ isPending: state.isPending }),
  );
  const term = debouncedQuery.trim();
  // Connected mode: OrvenCMS has no search API, so the palette offers navigation and commands.
  const demo = mode === 'demo';
  const search = useQuery({
    ...searchQuery(workspaceId, term),
    enabled: open && term.length >= 2 && demo,
  });
  const hotkeyList = useAppHotkeyList();

  const needle = query.trim().toLowerCase();
  const matches = (label: string) => needle === '' || label.toLowerCase().includes(needle);

  const commands = hotkeyList.filter(
    (item) =>
      item.appHotkey.id !== 'palette.open' &&
      item.registrations.some((r) => r.status === 'active') &&
      matches(item.appHotkey.meta?.name ?? item.appHotkey.id),
  );
  const navItems = navGroups(mode)
    .flatMap((g) => g.items)
    .filter((item) => matches(item.label));
  const hits = demo && term.length >= 2 ? (search.data ?? []) : [];
  const terms = searchTerms(term);
  const searching = demo && term.length >= 2 && (search.isFetching || debouncer.state.isPending);

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const openHit = (hit: SearchHit) => {
    close();
    switch (hit.kind) {
      case 'content':
        void navigate({ to: '/content/$id', params: { id: hit.id } });
        break;
      case 'collection':
        void navigate({ to: '/collections/$id', params: { id: hit.id } });
        break;
      case 'media':
        void navigate({ to: '/media', search: { q: hit.title } });
        break;
      case 'author':
        void navigate({ to: '/content', search: { author: hit.id } });
        break;
    }
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      title="Command palette"
      description="Jump to a page, run a command or search the workspace."
      className="max-w-xl"
    >
      <Command filter={false} query={query} onQueryChange={(next) => setQuery(next)}>
        <CommandInput
          placeholder={
            demo
              ? 'Search entries, media, collections, or type a command…'
              : 'Go to a page or run a command…'
          }
        />
        <CommandList className="max-h-[min(60vh,28rem)]">
          <CommandEmpty>
            {searching ? 'Searching…' : needle ? `Nothing matches “${query.trim()}”.` : null}
          </CommandEmpty>
          {HIT_GROUPS.map(({ kind, heading }) => {
            const group = hits.filter((hit) => hit.kind === kind);
            if (group.length === 0) return null;
            const Icon = HIT_ICONS[kind];
            return (
              <CommandGroup key={kind} heading={heading}>
                {group.map((hit) => (
                  <CommandItem
                    key={`${hit.kind}:${hit.id}`}
                    value={`${hit.kind}:${hit.id}`}
                    label={hit.title}
                    onSelect={() => openHit(hit)}
                  >
                    <Icon aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">
                        <HighlightMatches text={hit.title} terms={terms} />
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{hit.subtitle}</span>
                    </span>
                    {hit.status ? <StatusBadge status={hit.status} /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            );
          })}
          {commands.length > 0 ? (
            <CommandGroup heading="Commands">
              {commands.map((item) => {
                const registration = item.registrations.find((r) => r.status === 'active');
                const binding = resolveBinding(item.appHotkey.hotkey);
                return (
                  <CommandItem
                    key={item.appHotkey.id}
                    value={`command:${item.appHotkey.id}`}
                    label={item.appHotkey.meta?.name ?? item.appHotkey.id}
                    onSelect={() => {
                      close();
                      // Let the dialog close and focus return before the command runs.
                      window.setTimeout(() => registration?.trigger(), 0);
                    }}
                  >
                    <ZapIcon aria-hidden />
                    <span className="flex-1">{item.appHotkey.meta?.name}</span>
                    {binding ? <HotkeyKeys hotkey={binding} /> : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ) : null}
          {navItems.length > 0 ? (
            <CommandGroup heading="Go to">
              {navItems.map((item) => (
                <CommandItem
                  key={item.to}
                  value={`nav:${item.to}`}
                  label={item.label}
                  onSelect={() => {
                    close();
                    void navigate({ to: item.to });
                  }}
                >
                  <item.icon aria-hidden />
                  {item.label}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
