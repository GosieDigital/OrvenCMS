import {
  ActivityIcon,
  FileTextIcon,
  FolderTreeIcon,
  HashIcon,
  ImageIcon,
  LayersIcon,
  LayoutDashboardIcon,
  PenLineIcon,
  SettingsIcon,
  TerminalSquareIcon,
  UsersIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { FileRoutesByTo } from '@/routeTree.gen';
import type { ShellData } from '@/lib/types';

export interface NavItem {
  label: string;
  to: keyof FileRoutesByTo;
  icon: LucideIcon;
  /** Match only the exact path (the overview would otherwise match everything). */
  exact?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      { label: 'Overview', to: '/', icon: LayoutDashboardIcon, exact: true },
      { label: 'Content', to: '/content', icon: FileTextIcon },
      { label: 'Media Library', to: '/media', icon: ImageIcon },
      { label: 'Collections', to: '/collections', icon: LayersIcon },
      { label: 'Categories', to: '/categories', icon: FolderTreeIcon },
      { label: 'Tags', to: '/tags', icon: HashIcon },
    ],
  },
  {
    label: 'Management',
    items: [
      { label: 'Authors', to: '/authors', icon: PenLineIcon },
      { label: 'Users', to: '/users', icon: UsersIcon },
      { label: 'Activity Log', to: '/activity', icon: ActivityIcon },
    ],
  },
  {
    label: 'System',
    items: [
      { label: 'Developer Tools', to: '/developer', icon: TerminalSquareIcon },
      { label: 'Settings', to: '/settings', icon: SettingsIcon },
    ],
  },
];

/**
 * Connected mode shows only what OrvenCMS offers through its API: entries and media. Collections,
 * categories, tags, authors, users and the activity log exist only in the local demo.
 */
export const CONNECTED_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Organization',
    items: [
      { label: 'Overview', to: '/', icon: LayoutDashboardIcon, exact: true },
      { label: 'Content', to: '/orven/content', icon: FileTextIcon },
      { label: 'Media Library', to: '/orven/media', icon: ImageIcon },
    ],
  },
  {
    label: 'System',
    items: [
      { label: 'Developer Tools', to: '/developer', icon: TerminalSquareIcon },
      { label: 'Settings', to: '/settings', icon: SettingsIcon },
    ],
  },
];

export const navGroups = (mode: ShellData['mode']): NavGroup[] =>
  mode === 'connected' ? CONNECTED_NAV_GROUPS : NAV_GROUPS;
