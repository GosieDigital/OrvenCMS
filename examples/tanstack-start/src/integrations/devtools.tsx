import { TanStackDevtools } from '@tanstack/react-devtools';
import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import { formDevtoolsPlugin } from '@tanstack/react-form-devtools';
import { pacerDevtoolsPlugin } from '@tanstack/react-pacer-devtools';
import { hotkeysDevtoolsPlugin } from '@tanstack/react-hotkeys-devtools';

/**
 * One devtools shell with a panel per TanStack library. The root route imports this module
 * lazily and only when `import.meta.env.DEV` is true, so production bundles never contain it.
 */
export default function Devtools() {
  return (
    <TanStackDevtools
      config={{ position: 'bottom-right', hideUntilHover: true }}
      plugins={[
        { name: 'TanStack Query', render: <ReactQueryDevtoolsPanel /> },
        { name: 'TanStack Router', render: <TanStackRouterDevtoolsPanel /> },
        formDevtoolsPlugin(),
        pacerDevtoolsPlugin(),
        hotkeysDevtoolsPlugin(),
      ]}
    />
  );
}
