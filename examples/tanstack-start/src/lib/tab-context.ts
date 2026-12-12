/**
 * Per-tab workspace context (connected mode, Phase 3A.1, docs/ADR-0003-PER-TAB-CONTEXT.md).
 *
 * The organization cookie is shared by every tab of the browser. A tab that rendered
 * organization A must not read or write organization B because another tab switched. So each
 * tab pins the organization and the user it shows, and every server-function call from that
 * tab carries both as headers (`tabContextMiddleware` in `src/start.ts`). The server:
 *
 * - uses the tab's organization only if the signed-in user is a member (re-checked against
 *   `organizations.list()` on every request, like the cookie). It never falls back to another
 *   organization for a tab that named one;
 * - refuses the request when the session in the cookie belongs to a different user than the tab
 *   shows (another tab signed in to another account).
 *
 * The headers are hints from the browser, like the cookie: they can only narrow what the
 * signed-in user may do, never widen it. OrvenCMS still authorizes every call.
 */

export const TAB_ORGANIZATION_HEADER = 'x-orven-tab-organization';
export const TAB_USER_HEADER = 'x-orven-tab-user';

export interface TabContext {
  organizationId: string;
  userId: string;
}

/**
 * Module state lives once per browser tab. On the server the same module is shared by all
 * requests, so it is never written there.
 */
let pinned: TabContext | null = null;

const inBrowser = () => typeof window !== 'undefined';

/** Pins the context the tab first rendered. Later shell responses do not move it. */
export function pinTabContext(context: TabContext): void {
  if (inBrowser() && pinned === null) pinned = { ...context };
}

/** Moves the tab to another organization: only this tab's own switcher does that. */
export function setTabOrganization(organizationId: string): void {
  if (inBrowser() && pinned !== null) pinned = { ...pinned, organizationId };
}

/** Forgets the context: on sign-in and sign-out in this tab. The next shell pins it again. */
export function clearTabContext(): void {
  if (inBrowser()) pinned = null;
}

export function getTabContext(): TabContext | null {
  return pinned === null ? null : { ...pinned };
}

/** The headers a server-function call from this tab carries; none before the first shell. */
export function tabContextHeaders(): Record<string, string> {
  if (!inBrowser() || pinned === null) return {};
  return {
    [TAB_ORGANIZATION_HEADER]: pinned.organizationId,
    [TAB_USER_HEADER]: pinned.userId,
  };
}
