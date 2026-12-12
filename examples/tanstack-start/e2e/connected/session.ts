import { randomInt } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, open } from '../fixtures';

export const API = process.env.ORVEN_E2E_API_URL ?? '';
export const OWNER = {
  email: process.env.ORVEN_E2E_EMAIL ?? '',
  password: process.env.ORVEN_E2E_PASSWORD ?? '',
};
/** Optional second account with the viewer role in the same organization. */
export const VIEWER =
  process.env.ORVEN_E2E_VIEWER_EMAIL && process.env.ORVEN_E2E_VIEWER_PASSWORD
    ? { email: process.env.ORVEN_E2E_VIEWER_EMAIL, password: process.env.ORVEN_E2E_VIEWER_PASSWORD }
    : undefined;

export const SESSION_COOKIE = '__Host-orven_showcase_session';
export const ORGANIZATION_COOKIE = '__Host-orven_organization';
/** The known-device cookie (ADR-0002). */
export const DEVICE_COOKIE = '__Host-orven_showcase_device';

/** A documentation-range address per test, so OrvenCMS rate-limits sign-ins per test. */
export const testAddress = () => `198.51.100.${String(randomInt(1, 255))}`;

/** Signs in through the showcase's sign-in page. */
export async function signIn(page: Page, who: { email: string; password: string } = OWNER) {
  await open(page, '/sign-in');
  await submitSignIn(page, who);
}

/** Submits a sign-in form that is already open (possibly since before another tab signed in). */
export async function submitSignIn(page: Page, who: { email: string; password: string }) {
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

/** The showcase's session cookie as the browser stores it. */
export async function sessionCookie(context: BrowserContext) {
  return (await context.cookies()).find((cookie) => cookie.name === SESSION_COOKIE);
}

/** The showcase's known-device cookie as the browser stores it. */
export async function deviceCookie(context: BrowserContext) {
  return (await context.cookies()).find((cookie) => cookie.name === DEVICE_COOKIE);
}

/** The OrvenCMS session inside the showcase cookie (`v2.<kind>.<userId>.<token>.<csrf>`). */
export function apiSessionOf(value: string) {
  const [, kind, , token, csrfToken] = value.split('.');
  return {
    cookie: `${kind === 'h' ? '__Host-orven_session' : 'orven_session'}=${token ?? ''}`,
    csrfToken: csrfToken ?? '',
  };
}

/** Direct API access for setup and cleanup, signed in as the owner. */
export async function apiSession() {
  const response = await fetch(`${API}/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': testAddress() },
    body: JSON.stringify(OWNER),
  });
  if (!response.ok) throw new Error(`API sign-in failed: ${String(response.status)}`);
  const { csrfToken } = (await response.json()) as { csrfToken: string };
  const cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${API}${path}`, {
      method,
      headers: {
        cookie,
        'x-orven-csrf': csrfToken,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  return {
    call,
    get: async <T>(path: string) => (await (await call('GET', path)).json()) as T,
    logout: () => call('POST', '/v1/auth/logout'),
  };
}

export const SECOND_ORG = 'Showcase Second Org';

/**
 * A second organization for the switcher. Needs the platform:create-organization grant on the
 * owner (`pnpm --filter @orven/server admin platform-grant`); without it, tests that need two
 * organizations skip themselves.
 */
export async function ensureSecondOrganization() {
  const api = await apiSession();
  const { data } = await api.get<{ data: { name: string }[] }>('/v1/organizations');
  if (!data.some((org) => org.name === SECOND_ORG)) {
    await api.call('POST', '/v1/organizations', { name: SECOND_ORG });
  }
  await api.logout();
}
