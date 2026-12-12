import { defineConfig, devices } from '@playwright/test';

const PORT = 3101;
const apiUrl = process.env.ORVEN_E2E_API_URL;
const token = process.env.ORVEN_E2E_TOKEN;

if (!apiUrl || !token) {
  throw new Error(
    'The connected e2e suite needs a running OrvenCMS server: set ORVEN_E2E_API_URL and ORVEN_E2E_TOKEN (see docs/SDK-INTEGRATION.md).',
  );
}
const host = new URL(apiUrl).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error(
    `The connected e2e suite writes data and only runs against localhost, not ${host}.`,
  );
}

/**
 * Connected mode end to end: the production build (React, or Redact with ORVEN_RUNTIME=redact)
 * against a real local OrvenCMS server. The suite creates and deletes its own entry and image.
 */
export default defineConfig({
  testDir: './e2e/connected',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm build && vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      ORVEN_SHOWCASE_MODE: 'connected',
      ORVEN_API_URL: apiUrl,
      ORVEN_TOKEN: token,
      ...(process.env.ORVEN_RUNTIME && { ORVEN_RUNTIME: process.env.ORVEN_RUNTIME }),
    },
  },
});
