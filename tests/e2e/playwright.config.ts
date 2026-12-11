import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser E2E tests of the admin against the production builds of the admin and
 * server, backed by PostgreSQL. Run through `pnpm test:e2e` so Turborepo builds first.
 *
 * The server serves the built admin under /admin/ (same origin as the API, as in
 * production). `scripts/start-server.mjs` creates a fresh database for every run,
 * so the setup wizard is available.
 *
 * Env: ORVEN_TEST_DATABASE_URL (or ORVEN_E2E_DATABASE_URL): connection string of a
 * role with CREATEDB on PostgreSQL 15+.
 * Optional: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to use a preinstalled Chromium.
 */
const databaseUrl = process.env.ORVEN_E2E_DATABASE_URL ?? process.env.ORVEN_TEST_DATABASE_URL;
if (!databaseUrl)
  throw new Error('Set ORVEN_TEST_DATABASE_URL (see .env.example) to run E2E tests');

const SERVER_PORT = 3100;
export const SERVER_URL = `http://127.0.0.1:${String(SERVER_PORT)}`;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const adminDist = fileURLToPath(new URL('../../apps/admin/dist', import.meta.url));

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  // The scenarios build on one installation (setup runs once), so they are not retried.
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: SERVER_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(executablePath ? { launchOptions: { executablePath } } : {}),
      },
    },
  ],
  webServer: [
    {
      command: 'node scripts/start-server.mjs',
      url: `${SERVER_URL}/health/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
      env: {
        NODE_ENV: 'test',
        ORVEN_E2E_ADMIN_DATABASE_URL: databaseUrl,
        ORVEN_DEPLOYMENT_MODE: 'self-hosted',
        ORVEN_HOST: '127.0.0.1',
        ORVEN_PORT: String(SERVER_PORT),
        ORVEN_PUBLIC_URL: SERVER_URL,
        ORVEN_AUTO_MIGRATE: 'true',
        ORVEN_LOG_LEVEL: 'warn',
        // Sessions only (no bearer tokens), plain-HTTP cookies for localhost.
        ORVEN_AUTH_MODE: 'none',
        ORVEN_COOKIE_SECURE: 'false',
        ORVEN_PREVIEW_SECRET: 'e2e-preview-secret-not-for-production-use',
        ORVEN_ADMIN_DIR: adminDist,
      },
    },
  ],
});
