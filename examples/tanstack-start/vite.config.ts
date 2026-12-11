import { defineConfig, type PluginOption } from 'vite';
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

if (runtime === 'redact') {
  plugins.unshift(redact({ preset: 'full' }));
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  define: {
    'import.meta.env.VITE_ORVEN_RUNTIME': JSON.stringify(runtime),
  },
  ssr: {
    external: ['better-sqlite3'],
  },
  plugins,
});
