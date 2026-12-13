import { defineAppHotkeys } from '@tanstack/react-hotkeys';

/**
 * The application's keyboard catalog. Every global shortcut is declared here once, so the
 * command palette, the cheat sheet, Settings (rebinding) and the tests all read the same list.
 *
 * `Mod` is Cmd on macOS and Ctrl elsewhere. Browsers reserve Ctrl/Cmd+N for "new window" and
 * may never deliver it to the page, so "New entry" also answers to Mod+Alt+N.
 */
export const appHotkeys = defineAppHotkeys({
  'palette.open': {
    hotkey: 'Mod+K',
    meta: { name: 'Open command palette', group: 'General' },
  },
  'help.shortcuts': {
    hotkey: '?',
    meta: { name: 'Show keyboard shortcuts', group: 'General' },
  },
  'sidebar.toggle': {
    hotkey: 'Mod+B',
    meta: { name: 'Collapse or expand the sidebar', group: 'General' },
  },
  'content.new': {
    hotkey: { default: 'Mod+N', alternates: ['Mod+Alt+N'] },
    meta: {
      name: 'New',
      description:
        'Creates a content entry, or the item the current page lists (category, tag, collection).',
      group: 'Content',
    },
  },
  'editor.save': {
    hotkey: 'Mod+S',
    meta: { name: 'Save the entry', group: 'Content' },
  },
  'list.search': {
    hotkey: '/',
    meta: { name: 'Search the current list', group: 'Content' },
  },
  'nav.dashboard': {
    hotkey: ['G', 'D'],
    meta: { name: 'Go to Overview', group: 'Navigation' },
  },
  'nav.content': {
    hotkey: ['G', 'C'],
    meta: { name: 'Go to Content', group: 'Navigation' },
  },
  'nav.media': {
    hotkey: ['G', 'M'],
    meta: { name: 'Go to Media Library', group: 'Navigation' },
  },
  'nav.settings': {
    hotkey: ['G', 'S'],
    meta: { name: 'Go to Settings', group: 'Navigation' },
  },
});

declare module '@tanstack/react-hotkeys' {
  interface Register {
    appHotkeys: typeof appHotkeys;
  }
}

export const CUSTOM_HOTKEYS_STORAGE_KEY = 'orven.hotkeys';
