# ADR (showcase) 0003: per-tab organization and user context

- **Status:** Accepted (Phase 3A.1). Implemented in connected mode. Demo mode is unchanged
  (one local workspace cookie, no accounts).
- **Findings:** F7 (a tab writes into the organization another tab switched to), F8 (other tabs
  keep showing the previous user's data after an account switch). Remediation items S5, S6 and
  S7 in `PHASE-3A-REMEDIATION.md`.
- **Amends:** the rule "The workspace comes from the cookie on the server. Never accept a
  workspace id from the client" in the example's `CLAUDE.md`.

## Context

All tabs of a browser share the showcase's cookies: the session (`__Host-orven_showcase_session`)
and the organization preference (`orven_organization`). Before this change:

- **F7.** Tab 1 opens the editor in organization A. Tab 2 switches to organization B, which
  rewrites the cookie. Tab 1's next save resolves the organization from the cookie and creates
  the entry in B, while tab 1 still shows A. OrvenCMS allows it (the user is a member of both),
  so it is a wrong-target write by the same user, not an authorization bypass. It is still
  silent data in the wrong place.
- **F8.** Tab 2 signs in to another account. Tab 1 keeps the previous user's lists and entries
  on screen until it reloads. Its next requests already use the new session, so a save in tab 1
  would be made as the new user, from a page the previous user filled in.

## Options

1. **Per-tab context sent with each request; the server verifies it (chosen).**
2. **Organization in the URL** (`/orven/:organizationId/...`). Explicit and shareable, but every
   route, link and redirect changes, and F8 still needs a user check. Possible later.
3. **Expected organization only on writes** (S5 as first written). Stops wrong-target writes but
   lets tab 1 read B's data into A's screens, and does not cover F8.
4. **Cross-tab broadcast only.** Fast, but a hint: browsers without `BroadcastChannel`, a tab
   that is asleep, or a message that never arrives leave the hole open. Used in addition to (1),
   never alone.
5. **Sign the organization cookie (HMAC).** Protects against a forged value, which membership
   checks already make harmless. Does not help with tabs, which all hold the same genuine value.

## Decision

### The tab pins its context

`src/lib/tab-context.ts` holds `{ organizationId, userId }` in module state, which exists once per
browser tab and never on the server. The `_app` layout pins it from the first shell the tab
renders. Later shell responses do not move it. Only the tab's own organization switcher moves
it (`setTabOrganization`). Signing in to another account in that tab, signing out, and
`/session-changed` clear it.

A global client function middleware (`tabContextMiddleware` in `src/start.ts`) sends both as
headers with every server-function call from the browser: `x-orven-tab-organization` and
`x-orven-tab-user`. During SSR there is no tab yet; the server uses the cookies.

### The server verifies, and refuses instead of guessing

In `client.server.ts`, for every request:

- **User.** `getRequestOrvenClient` compares `x-orven-tab-user` with the user id stored in the
  session cookie (`v2.<kind>.<userId>.<token>.<csrf>`, from the login response). A different
  value throws `TabContextChangedError('account')`.
- **Organization.** `resolveOrvenContext` uses `x-orven-tab-organization` when present, else the
  cookie. A tab-supplied id must be a UUID and one of `organizations.list()` for the signed-in
  user, re-read on every request. Otherwise `TabContextChangedError('workspace')`. There is **no
  fallback** for a tab that named an organization: falling back is exactly the silent
  wrong-target write. The cookie keeps its lenient fallback for a stale preference.
- `endSessionIfSignedOut` turns the error into a redirect to `/session-changed?reason=…`. The
  cookies are kept: they belong to the browser's current, valid session. The router's cache
  handler navigates there without the editor's unsaved-changes prompt and clears the query
  cache. The page shows no data and offers a full reload.

### Organization cookie hygiene (S6)

With secure cookies the organization preference is `__Host-orven_organization` (host-only,
`Secure`, `Path=/`), so a sibling subdomain cannot plant one. It stays unsigned: every value is
re-checked against the user's memberships, and an HMAC would not help tabs that all hold the
same genuine value. Renaming it drops existing preferences once; users land on their default
organization.

### Tabs tell each other

`src/lib/session-channel.ts` posts `signed-in { userId }` and `signed-out` on a
`BroadcastChannel`. A tab whose pinned user differs goes to `/session-changed` at once; on
sign-out, tabs go to the sign-in page with their return path. Messages hold no token and no
content. A tab ignores its own messages. Organization switches are not broadcast: other tabs
keep their organization by design.

## Security properties

- **Authorization is unchanged.** OrvenCMS authorizes every call with the session's user. The
  showcase still checks membership for every organization id, from the cookie or a header. The
  headers can only narrow what the signed-in user can reach (a different member organization,
  or a refusal), never widen it. Forging them gives a user nothing they could not choose in the
  switcher.
- **No new credential.** The user id in the session cookie is not a secret (the shell shows it)
  and is never used for authorization; the cookie stays `HttpOnly`. A v1 cookie no longer parses,
  so users sign in once after the upgrade.
- **The broadcast is a convenience.** The server check (F8) and the strict organization check
  (F7) hold without it. The E2E suite deletes `BroadcastChannel` to prove that.
- **CSRF unchanged.** The headers are custom headers on same-origin server-function calls, which
  the CSRF middleware already restricts.

## Race conditions and in-flight requests

- A request already sent by tab 1 before tab 2 switched carries tab 1's organization, so it
  completes in the organization tab 1 showed.
- A request from tab 1 that arrives after tab 2 signed in to another account is refused (F8),
  whatever its timing relative to the broadcast.
- Tab 1's own switch: `setTabOrganization` runs when the switch succeeds, before the cache is
  reset. Queries for the old organization that finish late are removed with the cache.
- Two switches in different tabs at the same time: each tab keeps its own pin; the cookie ends
  with whichever wrote last and only decides what a new tab or a reload opens.

## Consequences

- A reload or a new tab opens the organization the cookie names (the last switch in any tab),
  like before. Only open tabs are pinned.
- An unsaved draft in a tab that another account took over is dropped with the page. Saving it
  as the new user would be the bug F8 describes. `docs/PHASE-3A-REMEDIATION.md` S3/S4 cover
  drafts for the same user.
- Sign-out checks the tab's user too (`signOutForTab`, Phase 3A.3): a stale tab that still
  shows another account than the cookie's session is sent to `/session-changed` and revokes
  nothing, so it cannot end the other account's session. A request that names no user is
  refused the same way: the only sign-out control is in the app shell, which pins the tab's user
  before it renders.
- Sign-in and the status check ignore the headers: they act on the browser's session.

## Tests

- Unit (`orven.service.test.ts`): a member organization from the tab is used; a non-member or
  malformed one is refused without falling back and without calling OrvenCMS; the cookie keeps
  its fallback; a tab of another user is refused.
- Unit: `tab-context.test.ts` (pinning, switching, clearing, no state on the server),
  `session-channel.test.ts` (delivery to other tabs only, message validation),
  `guard.server.test.ts` (redirect without touching the session), `session.server.test.ts`
  (v2 cookie, v1 refused), `start.test.ts` (middleware registered).
- E2E (`e2e/connected/tabs.spec.ts`, two pages in one browser context):
  - F7: tab 2 switches; tab 1's save lands in tab 1's organization (checked through the API:
    200 there, 404 in the other) and tab 1 keeps showing it.
  - F8: the same user signing in again in tab 2 leaves tab 1 alone; another account sends tab 1
    to `/session-changed` without the owner's data; Continue shows the new account.
  - F8 without `BroadcastChannel`: tab 1's save is refused by the server and nothing is written.
