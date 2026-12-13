import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Navigates and waits until React has hydrated, so clicks and shortcuts are handled. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

/** Fails the test when the page logs an error or throws, so silent breakage shows up. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      // Every Content-Security-Policy violation, enforced or report-only, is an error: the
      // policy must allow everything the app does and nothing else (`src/lib/csp.ts`).
      await page.addInitScript(() => {
        document.addEventListener(
          'securitypolicyviolation',
          (event) =>
            console.error(
              `CSP violation (${event.disposition}): ${event.effectiveDirective} ` +
                `blocked ${event.blockedURI || 'inline'}`,
            ),
          true,
        );
      });
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use(errors);
      expect(errors, 'browser errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
