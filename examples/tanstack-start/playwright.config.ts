import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;

/**
 * End-to-end tests run against the production build with a throwaway database under
 * `data/e2e`, so they never touch the database `pnpm dev` uses. The server seeds a fresh
 * database on first request.
 */
export default defineConfig({
  testDir: './e2e',
  testIgnore: ['connected/**'],
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `rm -rf data/e2e && pnpm build && vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      // Explicit, so a connected-mode shell environment cannot leak into the demo suite.
      ORVEN_SHOWCASE_MODE: 'demo',
      ORVEN_SHOWCASE_DB: 'data/e2e/orven.db',
      ORVEN_SHOWCASE_STORAGE: 'data/e2e/uploads',
    },
  },
});
