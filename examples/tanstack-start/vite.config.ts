import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultServerConditions, defineConfig, type Plugin, type PluginOption } from 'vite';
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

/**
 * `vite preview` (`pnpm start`) loads the server build lazily, on the first request. Load it at
 * start-up instead, so the entry's configuration check (`src/server.ts`) stops the server
 * before it listens: a production server without `ORVEN_SHOWCASE_MODE` must not start at all.
 */
function validateOnPreview(): Plugin {
  return {
    name: 'orven-showcase:validate-on-preview',
    async configurePreviewServer(server) {
      const outDir = server.config.environments.ssr?.build.outDir ?? 'dist/server';
      await import(pathToFileURL(join(server.config.root, outDir, 'server.js')).href);
    },
  };
}

const plugins: PluginOption[] = [
  validateOnPreview(),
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

export default defineConfig(({ command }) => ({
  resolve: { tsconfigPaths: true },
  define: {
    'import.meta.env.VITE_ORVEN_RUNTIME': JSON.stringify(runtime),
    // Every build is a production build for the fail-closed checks (`isProductionRuntime`),
    // even one made with NODE_ENV=development, which turns import.meta.env.PROD off.
    'import.meta.env.ORVEN_PRODUCTION_BUILD': JSON.stringify(command === 'build'),
  },
  ssr: {
    resolve: { conditions: [...SDK_CONDITIONS, ...defaultServerConditions] },
    ...(runtime === 'redact'
      ? { noExternal: true, external: ['better-sqlite3'] }
      : { external: ['better-sqlite3'] }),
  },
  build: {
    // Fonts stay files: inlined as `data:` URLs they would need `font-src data:` in the
    // Content-Security-Policy (`src/lib/csp.ts`), which allows `'self'` only.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
  },
  plugins,
}));
