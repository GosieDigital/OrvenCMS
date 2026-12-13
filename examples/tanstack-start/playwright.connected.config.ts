import { defineConfig, devices } from '@playwright/test';
import { prerequisitesRequired, STRICT_ENV } from './e2e/prerequisites';

const PORT = 3101;
const apiUrl = process.env.ORVEN_E2E_API_URL;
const email = process.env.ORVEN_E2E_EMAIL;
const password = process.env.ORVEN_E2E_PASSWORD;

if (!apiUrl || !email || !password) {
  throw new Error(
    'The connected e2e suite needs a running self-hosted OrvenCMS server and a local account: ' +
      'set ORVEN_E2E_API_URL, ORVEN_E2E_EMAIL and ORVEN_E2E_PASSWORD (see docs/AUTHENTICATION.md).',
  );
}
// In CI this suite is a required check: every test must run, so a missing viewer account or
// organization grant fails instead of skipping (e2e/prerequisites.ts).
if (process.env.CI && !prerequisitesRequired()) {
  throw new Error(`CI runs the connected e2e suite with ${STRICT_ENV}=true.`);
}
const host = new URL(apiUrl).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error(
    `The connected e2e suite writes data and only runs against localhost, not ${host}.`,
  );
}

/**
 * Connected mode end to end: the production build (React, or Redact with ORVEN_RUNTIME=redact)
 * against a real local OrvenCMS server, signing in as real local accounts. The suite creates and
 * deletes its own entries and images.
 *
 * Every test sends its own `X-Forwarded-For` address, and the showcase runs with
 * ORVEN_SHOWCASE_TRUSTED_PROXIES=127.0.0.1,::1 (Playwright connects from localhost), so OrvenCMS
 * (which must trust the showcase as a proxy: ORVEN_TRUST_PROXY=true, or ORVEN_TRUSTED_PROXIES
 * once core ADR 0018 is merged) rate-limits sign-ins per test, as it would per visitor behind a
 * proxy. The showcase's own pre-limit (S2) is per test address as well.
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
      ORVEN_SHOWCASE_TRUSTED_PROXIES: '127.0.0.1,::1',
      ...(process.env.ORVEN_RUNTIME && { ORVEN_RUNTIME: process.env.ORVEN_RUNTIME }),
    },
  },
});
