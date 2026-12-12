import { defaultServerConditions, defineConfig, type PluginOption } from 'vite';
import { devtools } from '@tanstack/devtools-vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { redact } from '@tanstack/redact/vite';

/**
 * ORVEN_RUNTIME selects the React runtime. The default is React 19. `redact` swaps react and
 * react-dom for TanStack Redact through its official Vite plugin, for comparison only.
 * See docs/TANSTACK-INTEGRATIONS.md#tanstack-redact for the evaluation.
 */
const runtime = process.env.ORVEN_RUNTIME === 'redact' ? 'redact' : 'react';

const plugins: PluginOption[] = [
  devtools({ removeDevtoolsOnBuild: true }),
  tailwindcss(),
  tanstackStart(),
  viteReact(),
];

// Redact's Start guide: add the plugin after Start and React, and bundle server dependencies
// so Vite can redirect their React imports too. better-sqlite3 is a native addon and stays
// external either way.
if (runtime === 'redact') {
  plugins.push(redact({ preset: 'full' }));
}

/**
 * `@orven/sdk` is linked from the monorepo (`link:../../packages/sdk`) and exports its TypeScript
 * source under the `@orven/source` condition, as every OrvenCMS package does. The SDK runs only on
 * the server (server functions), so only the SSR environment needs the condition.
 */
const SDK_CONDITIONS = ['@orven/source'];

export default defineConfig({
  resolve: { tsconfigPaths: true },
  define: {
    'import.meta.env.VITE_ORVEN_RUNTIME': JSON.stringify(runtime),
  },
  ssr: {
    resolve: { conditions: [...SDK_CONDITIONS, ...defaultServerConditions] },
    ...(runtime === 'redact'
      ? { noExternal: true, external: ['better-sqlite3'] }
      : { external: ['better-sqlite3'] }),
  },
  plugins,
});
