/// <reference types="vite/client" />
import { HeadContent, Scripts, createRootRouteWithContext } from '@tanstack/react-router';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import type { CustomHotkeys } from '@tanstack/react-hotkeys';
import { Suspense, lazy, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Toaster } from '@/components/ui/toast';
import { ThemeProvider, themeBootScript } from '@/lib/theme';
import { CUSTOM_HOTKEYS_STORAGE_KEY, appHotkeys } from '@/integrations/hotkeys';
import { getPlatform } from '@/integrations/platform';
import type { RouterContext } from '@/router';
import appCss from '../styles.css?url';

// Dev-only: the dynamic import sits behind a compile-time constant, so production builds drop
// the devtools and every panel plugin.
const Devtools = import.meta.env.DEV ? lazy(() => import('@/integrations/devtools')) : () => null;

export const Route = createRootRouteWithContext<RouterContext>()({
  beforeLoad: () => ({ platform: getPlatform() }),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'OrvenCMS' },
      {
        name: 'description',
        content: 'OrvenCMS: an editorial content workspace built on the TanStack ecosystem.',
      },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico' },
    ],
    scripts: [{ children: themeBootScript }],
  }),
  shellComponent: RootDocument,
});

function readCustomHotkeys(): CustomHotkeys | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CUSTOM_HOTKEYS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CustomHotkeys) : null;
  } catch {
    return null;
  }
}

function RootDocument({ children }: { children: ReactNode }) {
  const [customHotkeys, setCustomHotkeys] = useState<CustomHotkeys | null>(readCustomHotkeys);
  const platform = Route.useRouteContext({ select: (context) => context.platform });
  // Marks the document interactive once React has hydrated. End-to-end tests wait for it
  // before clicking. The app shell can hydrate later; tests that press shell shortcuts also
  // wait for `data-shell-hotkeys` (set by GlobalHotkeys).
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return (
    // The boot script sets the theme class before React hydrates, so the attribute differs.
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <ThemeProvider>
          <HotkeysProvider
            appHotkeys={appHotkeys}
            customHotkeys={customHotkeys}
            onCustomHotkeysChange={(next) => {
              setCustomHotkeys(next);
              window.localStorage.setItem(CUSTOM_HOTKEYS_STORAGE_KEY, JSON.stringify(next));
            }}
            // ui-sdk widgets call preventDefault on keys they handle; let global shortcuts
            // still see those events.
            defaultOptions={{ platform, hotkey: { ignoreDefaultPrevented: true } }}
          >
            {children}
            <Toaster />
          </HotkeysProvider>
        </ThemeProvider>
        <Suspense>
          <Devtools />
        </Suspense>
        <Scripts />
      </body>
    </html>
  );
}
