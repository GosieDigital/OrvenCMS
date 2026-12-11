import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The admin consumes workspace packages from source (no pre-build needed in dev).
const SOURCE_CONDITION = '@orven/source';
const apiTarget = process.env.ORVEN_API_PROXY_TARGET ?? 'http://localhost:3000';

// Production builds are served by the OrvenCMS server under /admin/ (same origin as the API).
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/admin/' : '/',
  plugins: [react()],
  resolve: {
    conditions: [SOURCE_CONDITION, 'module', 'browser', 'development|production'],
  },
  server: {
    port: 5173,
    strictPort: true,
    // `/api/*` is forwarded to the OrvenCMS server, so the browser talks to one origin.
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: { sourcemap: true },
}));
