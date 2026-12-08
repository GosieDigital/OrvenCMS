import { defineConfig, devices } from '@playwright/test';

/**
 * Browser E2E tests of the admin against the production builds of the admin and
 * server, backed by PostgreSQL. Run through `pnpm test:e2e` so Turborepo builds first.
 *
 * Env: ORVEN_TEST_DATABASE_URL (database used by the server; migrated on startup).
 * Optional: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to use a preinstalled Chromium.
 */
const databaseUrl = process.env.ORVEN_E2E_DATABASE_URL ?? process.env.ORVEN_TEST_DATABASE_URL;
if (!databaseUrl)
  throw new Error('Set ORVEN_TEST_DATABASE_URL (see .env.example) to run E2E tests');

const SERVER_PORT = 3100;
const ADMIN_PORT = 4173;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export const E2E_AUTH = {
  secret: 'orven-test-secret-do-not-use-in-production',
  issuer: 'orven-test',
  audience: 'orven-api',
};

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${String(ADMIN_PORT)}`,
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
      command: 'pnpm --filter @orven/server start',
      url: `http://127.0.0.1:${String(SERVER_PORT)}/health/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'test',
        DATABASE_URL: databaseUrl,
        ORVEN_PORT: String(SERVER_PORT),
        ORVEN_AUTO_MIGRATE: 'true',
        ORVEN_LOG_LEVEL: 'warn',
        ORVEN_AUTH_MODE: 'local',
        ORVEN_LOCAL_AUTH_SECRET: E2E_AUTH.secret,
        ORVEN_LOCAL_AUTH_ISSUER: E2E_AUTH.issuer,
        ORVEN_AUTH_AUDIENCE: E2E_AUTH.audience,
      },
    },
    {
      command: 'pnpm --filter @orven/admin preview',
      url: `http://127.0.0.1:${String(ADMIN_PORT)}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { ORVEN_API_PROXY_TARGET: `http://127.0.0.1:${String(SERVER_PORT)}` },
    },
  ],
});
