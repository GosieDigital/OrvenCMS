import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { detectPlatform } from '@tanstack/react-hotkeys';
import type { HotkeyPlatform } from '@tanstack/react-hotkeys';

/**
 * The reader's platform, so the server renders "⌘K" for macOS readers and "Ctrl+K" for others,
 * and hydration matches. On the server it reads the request's User-Agent; in the browser,
 * navigator.userAgent.
 */
export const getPlatform = createIsomorphicFn()
  .server((): HotkeyPlatform => detectPlatform(getRequestHeader('user-agent') ?? ''))
  .client((): HotkeyPlatform => detectPlatform(navigator.userAgent));
