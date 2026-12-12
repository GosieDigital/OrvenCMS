import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, isRedirect, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import {
  BellIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/components/ui/toast';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { RelativeTime } from '@/components/app/relative-time';
import { signOutFn } from '@/server/functions/auth.functions';
import { switchWorkspace } from '@/server/functions/shell.functions';
import { markNotificationsReadFn } from '@/server/functions/workspace.functions';
import { notificationsQuery, shellQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { initials } from '@/lib/format';
import { announceSession } from '@/lib/session-channel';
import { clearTabContext, setTabOrganization } from '@/lib/tab-context';
import { THEMES, useTheme } from '@/lib/theme';
import type { Theme } from '@/lib/theme';
import { USER_ROLE_LABELS } from '@/lib/domain';
import type { ActivityItem, ShellData } from '@/lib/types';
import { Breadcrumbs } from './breadcrumbs';
import { useCommandPalette } from './command-palette';
import { useShortcutsDialog } from './shortcuts-dialog';

export function AppHeader({ shell }: { shell: ShellData }) {
  const palette = useCommandPalette();
  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      <WorkspaceSwitcher shell={shell} />
      <Separator orientation="vertical" className="mx-1 hidden h-5 self-center md:block" />
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      <Button
        variant="outline"
        size="sm"
        className="hidden w-56 justify-start text-muted-foreground sm:inline-flex"
        onClick={() => palette.setOpen(true)}
      >
        <SearchIcon data-icon="inline-start" />
        <span className="flex-1 text-left">Search…</span>
        <AppHotkeyKbd id="palette.open" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="sm:hidden"
        aria-label="Search"
        onClick={() => palette.setOpen(true)}
      >
        <SearchIcon />
      </Button>
      {shell.mode === 'demo' ? <Notifications workspaceId={shell.workspace.id} /> : null}
      <ThemeMenu />
      <UserMenu shell={shell} />
    </header>
  );
}

function WorkspaceSwitcher({ shell }: { shell: ShellData }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const mutation = useMutation({
    // Called directly, not through useServerFn: a sign-in redirect then fails the mutation and
    // reaches the router's cache handler (return path, cache cleared) instead of resolving to
    // undefined here.
    mutationFn: (workspaceId: string) => switchWorkspace({ data: { workspaceId } }),
    onSuccess: async (workspace) => {
      // Only this tab moves. Other tabs keep the organization they show, even though the cookie
      // now names this one (docs/ADR-0003-PER-TAB-CONTEXT.md).
      setTabOrganization(workspace.id);
      // Every cached query belongs to the old workspace. The shell is reset in place rather than
      // removed: clear() would detach the mounted header's observer from the shell query, so the
      // header would keep showing the old workspace until a reload.
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== shellQuery.queryKey[0],
      });
      await queryClient.resetQueries({ queryKey: shellQuery.queryKey });
      // Detail pages (an entry, a collection) don't exist in the other workspace.
      const [first = '', second = ''] = pathname.split('/').slice(1);
      const section = first === 'orven' ? `/orven/${second}` : `/${first}`;
      await navigate({ to: section === '/' ? '/' : section });
      await router.invalidate();
      toast.success(`Switched to ${workspace.name}`);
    },
    onError: (error) => {
      if (!isRedirect(error)) toast.error('Could not switch workspace.');
    },
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="max-w-48 gap-2 px-2"
            disabled={mutation.isPending}
          >
            <span className="truncate font-medium">{shell.workspace.name}</span>
            <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={shell.workspace.id}
            onValueChange={(value) => {
              if (typeof value === 'string' && value !== shell.workspace.id) mutation.mutate(value);
            }}
          >
            {shell.workspaces.map((ws) => (
              <DropdownMenuRadioItem key={ws.id} value={ws.id}>
                <span className="flex min-w-0 flex-col">
                  <span>{ws.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{ws.description}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/settings" />}>
          <SettingsIcon />
          Workspace settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const ACTION_VERBS: Record<ActivityItem['action'], string> = {
  created: 'created',
  updated: 'updated',
  published: 'published',
  unpublished: 'unpublished',
  scheduled: 'scheduled',
  submitted: 'submitted for review',
  archived: 'archived',
  deleted: 'deleted',
  uploaded: 'uploaded',
  invited: 'invited',
};

export function describeActivity(item: ActivityItem): string {
  return `${item.actor?.name ?? 'System'} ${ACTION_VERBS[item.action]} ${item.subjectLabel}`;
}

function Notifications({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const { data } = useQuery(notificationsQuery(workspaceId));
  const markRead = useServerFn(markNotificationsReadFn);
  const mutation = useMutation({
    mutationFn: () => markRead(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.notifications(workspaceId) }),
  });
  const unread = data?.unreadCount ?? 0;
  const readAt = data?.readAt ? Date.parse(data.readAt) : 0;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          >
            <BellIcon />
            {unread > 0 ? (
              <span className="num absolute -top-0.5 -right-0.5 min-w-4 bg-primary px-0.5 text-[10px] leading-4 text-primary-foreground">
                {unread > 99 ? '99+' : unread}
              </span>
            ) : null}
          </Button>
        }
      />
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-sm font-medium">Notifications</p>
          <Button
            variant="ghost"
            size="xs"
            disabled={unread === 0 || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <CheckIcon data-icon="inline-start" />
            Mark all read
          </Button>
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {(data?.items ?? []).map((item) => {
            const isUnread = Date.parse(item.createdAt) > readAt;
            return (
              <li
                key={item.id}
                className="flex gap-2 border-b border-border px-3 py-2 last:border-0"
              >
                <span
                  aria-hidden
                  className={`mt-1.5 size-1.5 shrink-0 ${isUnread ? 'bg-primary' : 'bg-transparent'}`}
                />
                <div className="min-w-0 text-sm">
                  <p className="text-pretty">
                    {isUnread ? <span className="sr-only">Unread: </span> : null}
                    {describeActivity(item)}
                  </p>
                  <RelativeTime iso={item.createdAt} className="text-xs text-muted-foreground" />
                </div>
              </li>
            );
          })}
          {data && data.items.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing new.</li>
          ) : null}
        </ul>
        <div className="border-t border-border px-3 py-2">
          <Link to="/activity" className="text-sm underline-offset-4 hover:underline">
            Open the activity log
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const THEME_META: Record<Theme, { label: string; icon: typeof SunIcon }> = {
  light: { label: 'Light', icon: SunIcon },
  dark: { label: 'Dark', icon: MoonIcon },
  system: { label: 'System', icon: MonitorIcon },
};

function ThemeMenu() {
  const { theme, resolved, setTheme } = useTheme();
  const Icon = resolved === 'dark' ? MoonIcon : SunIcon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Theme: ${THEME_META[theme].label}`}>
            <Icon />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => {
              if (THEMES.includes(value as Theme)) setTheme(value as Theme);
            }}
          >
            {THEMES.map((option) => {
              const OptionIcon = THEME_META[option].icon;
              return (
                <DropdownMenuRadioItem key={option} value={option}>
                  <OptionIcon />
                  {THEME_META[option].label}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ shell }: { shell: ShellData }) {
  const shortcuts = useShortcutsDialog();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const signOutMutation = useMutation({
    mutationFn: () => signOutFn(),
    onSuccess: async ({ outcome }) => {
      // Navigate first so no mounted query refetches with the ended session, then forget
      // everything cached for this user.
      await navigate({ to: '/sign-in', search: { reason: 'signed-out' }, replace: true });
      queryClient.clear();
      clearTabContext();
      // Every other tab of this browser lost the session too.
      announceSession({ type: 'signed-out' });
      if (outcome === 'already-ended')
        toast.info('Signed out on this device. The OrvenCMS session had already ended.');
      if (outcome === 'unconfirmed')
        toast.warning('Signed out on this device only', {
          description:
            'OrvenCMS could not confirm the end of the session. It stays valid until it expires.',
        });
    },
    onError: () => toast.error('Could not sign out. Try again.'),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Account: ${shell.user.name}`}>
            <span className="grid size-6 place-items-center bg-muted text-[11px] font-semibold">
              {initials(shell.user.name)}
            </span>
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
            <span className="text-sm font-medium text-foreground" data-testid="current-user">
              {shell.user.name}
            </span>
            {shell.mode === 'connected' && shell.user.email ? (
              <span className="truncate text-xs">{shell.user.email}</span>
            ) : null}
            <span className="text-xs">
              {shell.user.title} · {USER_ROLE_LABELS[shell.user.role]}
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => shortcuts.setOpen(true)}>
          <KeyboardIcon />
          Keyboard shortcuts
          <AppHotkeyKbd id="help.shortcuts" className="ml-auto" />
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link to="/settings" />}>
          <SettingsIcon />
          Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {shell.mode === 'connected' ? (
          <DropdownMenuItem
            disabled={signOutMutation.isPending}
            onClick={() => signOutMutation.mutate()}
          >
            <LogOutIcon />
            {signOutMutation.isPending ? 'Signing out…' : 'Sign out'}
          </DropdownMenuItem>
        ) : (
          <p className="px-2 py-1.5 text-xs text-pretty text-muted-foreground">
            Local demo: there is no sign-in. Everyone using this server acts as {shell.user.name}.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
