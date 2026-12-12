import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import viteReact from '@vitejs/plugin-react';

export default defineConfig({
  // `@orven/source` resolves the workspace SDK to its TypeScript source (see vite.config.ts).
  resolve: { tsconfigPaths: true, conditions: ['@orven/source'] },
  ssr: { resolve: { conditions: ['@orven/source', ...defaultServerConditions] } },
  plugins: [viteReact()],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
  },
});
