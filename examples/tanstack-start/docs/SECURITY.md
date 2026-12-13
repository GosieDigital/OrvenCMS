# Security

The security review for the showcase, covering both modes (updated for Phase 3A). Passing tests
do not make the app secure: this page lists what was checked, how, and what is still open.
Authentication details are in `AUTHENTICATION.md`.

## Boundaries

| Boundary                   | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Where                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Browser → showcase server  | Only server functions and one file route (`/uploads/*`, demo). Every input is Zod-validated. The CSRF middleware in `src/start.ts` rejects server-function calls that are not same-origin (`Sec-Fetch-Site`, `Origin` or `Referer`)                                                                                                                                                                                                                                                    | `src/server/functions/*`                               |
| Mode selection             | Environment only (`ORVEN_SHOWCASE_MODE`). In production (any `vite build` output, even one built with `NODE_ENV=development`, or `NODE_ENV=production`) the mode must be set explicitly: a missing, blank or invalid value stops the server at start-up (`src/server.ts`, `vite.config.ts`), so it never falls back to the demo. Demo services, the SQLite connection and the demo reset throw in connected mode before they touch anything, and connected services throw in demo mode | `src/server/config.server.ts`, `e2e/startup.spec.ts`   |
| Identity (connected)       | Each visitor's own OrvenCMS session. No shared token: `ORVEN_TOKEN` is a configuration error                                                                                                                                                                                                                                                                                                                                                                                           | `src/server/orven/auth.server.ts`, `session.server.ts` |
| Showcase server → OrvenCMS | One SDK client per request, carrying that visitor's session cookie and CSRF token. Nothing is cached across requests                                                                                                                                                                                                                                                                                                                                                                   | `src/server/orven/client.server.ts`                    |
| Organization               | The cookie is a preference, accepted only if the signed-in user's `organizations.list()` contains it. OrvenCMS enforces membership (404) and permissions (403) on every call                                                                                                                                                                                                                                                                                                           | `selectOrvenContext`, OrvenCMS API                     |
| Server-only code           | Files ending in `.server.ts`, which Start's import protection keeps out of the client                                                                                                                                                                                                                                                                                                                                                                                                  | build output                                           |

## Review (Phase 3A)

| Area                   | Finding                                                                                                                                                                                                                                                                                                                             | Evidence                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shared identity        | Removed. Every API call carries the signed-in user's session. Two users get their own organizations and permissions                                                                                                                                                                                                                 | mocked integration test (two users); live E2E (owner and viewer)                                                                                                   |
| Session token custody  | Stored in an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie on the showcase origin. Not in responses, the query cache, `localStorage`, `sessionStorage` or logs                                                                                                                                                                  | E2E asserts cookie flags and empty storage; unit test with a log spy                                                                                               |
| Known-device custody   | OrvenCMS device token in an `HttpOnly; Secure; SameSite=Strict` `__Host-orven_showcase_device` cookie with the API's expiry (≤ 30 days), sent to OrvenCMS only on `POST /v1/auth/login`. Never in responses, storage, logs or other API calls                                                                                       | Unit (parsing, forwarding only on login, lifecycle, logs); live (lockout exemption, revocation, wrong account); E2E (flags, BFF forwarding, tampering, cross-site) |
| Session fixation       | Signing in ends the previous session in the browser and issues a new one. OrvenCMS creates the token, so the showcase cannot be handed a chosen one                                                                                                                                                                                 | unit tests; E2E                                                                                                                                                    |
| Expiry and revocation  | OrvenCMS decides. A 401 clears the cookie and redirects to sign-in, from SSR, queries and mutations alike. Sign-out revokes on the server, and a replayed old cookie gets 401                                                                                                                                                       | E2E: revoke during a page load and during an editor save; replay check                                                                                             |
| CSRF                   | Browser → showcase: explicit CSRF middleware in `src/start.ts` on every server function, GET included. Cross-site, same-site, foreign-origin, foreign-referer and header-less calls get 403. Showcase → OrvenCMS: `X-Orven-CSRF` on unsafe methods only. A forged CSRF token cannot sign a user out                                 | E2E replays a real call with each header set (fails without the middleware); unit test pins the configuration; live test                                           |
| Framing, CSP           | Enforced Content-Security-Policy with a per-request nonce on every response (see "Content-Security-Policy" below), `frame-ancestors 'none'` and `X-Frame-Options: DENY`. Evidence: `src/lib/csp.test.ts`, `src/start.test.ts`, `e2e/csp.spec.ts`, `e2e/connected/csp.spec.ts`                                                       |
| Open redirects         | `safeRedirect` accepts same-origin paths only                                                                                                                                                                                                                                                                                       | unit tests; E2E with `//evil.example`                                                                                                                              |
| Organization switching | A forged or foreign organization cookie falls back to a real membership. Nothing is requested from the foreign organization                                                                                                                                                                                                         | mocked integration test; E2E with a forged cookie                                                                                                                  |
| Tabs (F7, F8)          | Each tab sends the organization and user it shows. A tab's organization must be a membership (no fallback); a tab of another user than the session is refused and sent to `/session-changed`, for sign-out too, and so is a sign-out that names no user (it revokes nothing then). Sign-in and sign-out are broadcast to other tabs | unit tests; E2E with two tabs, with and without `BroadcastChannel`                                                                                                 |
| Authorization          | Disabled buttons are convenience only. A viewer's direct API write with their own session gets 403                                                                                                                                                                                                                                  | E2E                                                                                                                                                                |
| Error messages         | Conflicts map by the API's stable `reason`, never by message text. Network failures become generic messages. OrvenCMS `detail` is shown only for problems the API exposes (non-5xx)                                                                                                                                                 | unit tests                                                                                                                                                         |
| Secrets in logs        | SDK error logs contain method, path, status, code and request id only. Config errors name variables, not values. Sign-in failures never echo the password                                                                                                                                                                           | unit tests with spies                                                                                                                                              |
| Client bundle          | A scan of `dist/client` found no SDK client code, no cookie names, no CSRF header and none of the local test credentials                                                                                                                                                                                                            | manual scan after `pnpm build` (2026-12-12)                                                                                                                        |
| Media                  | Previews load directly from the API. The API now sends `Cross-Origin-Resource-Policy: cross-origin` on `GET /media/*` only, and every other route keeps `same-origin` and the other security headers. The showcase's `/orven-media/*` proxy is removed                                                                              | API regression test; live `curl`; E2E checks the images load                                                                                                       |
| Uploads                | Type allow-list and the 10 MB limit are checked in the browser and on the showcase server. OrvenCMS repeats both and checks magic bytes. SVG is not accepted                                                                                                                                                                        | unit tests                                                                                                                                                         |
| Markdown and rich text | Rendered without raw HTML. Stored links must pass the server's safe-URL rule                                                                                                                                                                                                                                                        | unit tests                                                                                                                                                         |
| `ORVEN_API_URL`        | http(s), fixed at startup. The browser never chooses a host                                                                                                                                                                                                                                                                         | unit tests                                                                                                                                                         |
| Sign-out outcome       | Sign-out reports `revoked`, `already-ended` or `unconfirmed`. When OrvenCMS could not confirm it (network error, refused CSRF), the UI says the session stays valid until it expires instead of claiming success. The cookie is cleared in every case                                                                               | unit tests (offline API, forged CSRF); live test                                                                                                                   |
| Switching after expiry | Switching organization after the session ended redirects to sign-in with the return path, without an error toast                                                                                                                                                                                                                    | E2E                                                                                                                                                                |
| Expiry while editing   | With unsaved changes the editor asks for the password in place (email fixed), keeps the draft in memory only and retries the save for the same user id. Without changes the sign-in redirect is unchanged                                                                                                                           | E2E: expire then save (wrong and right password), "Not now", clean editor; storage checked; unit tests                                                             |
| Production cookie      | `ORVEN_SHOWCASE_COOKIE_SECURE=false` is refused in production: a production build (what `pnpm start` serves) or `NODE_ENV=production`, so also when `NODE_ENV` is unset. Production therefore needs HTTPS and always gets `Secure`, `__Host-` cookies                                                                               | unit test (`config.server.test.ts`); `e2e/startup.spec.ts` starts the built server with it and expects a refusal                                                   |
| Host disclosure        | The signed-out sign-in page and its status call name no OrvenCMS host or URL (the API may be internal); signed-in pages show the host. `e2e/connected/auth.spec.ts` "the sign-in page does not disclose the OrvenCMS host to signed-out visitors"                                                                                   |

## Dependency audit

`pnpm audit`, run on 2026-12-12 (no dependency changes in Phase 3A):

| Project                   | Result                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository root           | No known vulnerabilities                                                                                                                                                                                                                                                              |
| `examples/tanstack-start` | 1 moderate: GHSA-67mh-4wv8-2f99 in `esbuild <=0.24.2`. It is reached only through `drizzle-kit > @esbuild-kit/esm-loader`, a dev dependency, and concerns esbuild's dev server, which drizzle-kit does not start. Not upgraded blindly; revisit when drizzle-kit drops `@esbuild-kit` |

## Open risks

- **The OrvenCMS session token sits in the showcase cookie.** It is HttpOnly and bound to the
  origin, but whoever controls the showcase server could replay a token until OrvenCMS expires
  or revokes it (idle 2 hours, at most 7 days).
- **Shared login budget (F1).** OrvenCMS counts failed logins per client IP (successes are
  refunded since #26). It sees each visitor's address only in one setup, see
  [the deployment matrix](#login-rate-limits-deployment-matrix). In every other setup the
  visitors share one bucket, so one person guessing passwords blocks sign-in for everyone until
  the window passes. Since Phase 3A.2 the showcase's own pre-limit (S2, 5 failures per visitor
  and 15 minutes) caps how fast one visitor spends that bucket, but it is a mitigation, not a
  fix: the shared bucket remains until OrvenCMS sees each visitor's address (U1, #48).
- **Account lockout and known devices (F2, F9).** Mitigated in Phase 3A.2 for known devices
  ([ADR-0002](ADR-0002-KNOWN-DEVICE.md), accepted). OrvenCMS locks an account for 15 minutes
  after 10 failures from any address; a browser that signed in before (a "known device") is
  exempt, with the password still checked. The showcase now keeps the OrvenCMS device token in
  `__Host-orven_showcase_device` (HttpOnly, Secure, SameSite=Strict, Path=/, the API's expiry,
  at most 30 days) and forwards it on sign-in only. **Remaining risk:** a second long-lived
  credential in the browser. A stolen device cookie lets the thief skip the lock for one account,
  for at most 5 wrong passwords, never without the password. Sign-out keeps it; there is no
  "forget this browser" (it would only forget locally; see U2). **Not fixed:** an account can
  still be locked by someone else for every browser without a device cookie (a new browser,
  cleared cookies), and the showcase pre-limit does not prevent it, because OrvenCMS counts
  failures since the last success with no time window (backlog B7).
- **Forwarded addresses (U1, showcase side).** Fixed in Phase 3A.2. The showcase reads
  `X-Forwarded-For` only when the socket peer is listed in `ORVEN_SHOWCASE_TRUSTED_PROXIES`
  (IP addresses and CIDR ranges, empty by default), and walks it from the right
  (`src/server/client-ip.server.ts`, the same rule as core ADR 0018). A header from any other
  peer is ignored. `ORVEN_SHOWCASE_TRUST_PROXY=true`, `/0` and invalid entries are refused at
  start-up. **Remaining risk:** an entry that covers visitor addresses lets those visitors
  choose their own bucket; list only your proxies.
- **Sign-in pre-limit (S2, F1).** Added in Phase 3A.2. The showcase allows 5 failed sign-ins per
  visitor address per 15 minutes (configurable) before it stops calling OrvenCMS. It is keyed by
  the resolved address, never by a cookie, so clearing cookies does not reset it. It is in
  memory per process and is an extra layer: OrvenCMS's per-IP limit, account lock and
  known-device failures stay in force behind it. See
  [`DEPLOYMENT.md`, the layers](DEPLOYMENT.md#sign-in-limits-the-layers).
- **Organization preference cookie (F7).** Fixed in Phase 3A.1
  ([ADR 0003](ADR-0003-PER-TAB-CONTEXT.md)): each tab sends the organization it shows, and the
  server uses it only if the user is a member, refusing instead of falling back. The cookie is
  `__Host-` prefixed when cookies are secure. It is still unsigned: a value can only choose among
  the user's own memberships. Demo mode keeps one workspace cookie for all tabs.
- **Lost edits when the session ends (F5).** Mitigated in Phase 3A.1. While the connected
  editor has unsaved changes, a session-ended answer opens a sign-in dialog over the editor
  instead of the sign-in page. The email is fixed to the tab's account. After sign-in the
  failed save is retried, only if OrvenCMS returns the same user id. A failed **publish** is not
  replayed: the dialog says nothing was published, and after sign-in the editor asks "Publish
  now?". Only that explicit confirmation sends a publish, as a new request that OrvenCMS and the
  showcase check again (session user, tab organization, revision, `content:publish`). "Not now"
  drops the pending publish. **Local recovery boundary:**
  the draft lives only in the page's memory (React state). Nothing is written to
  `localStorage`, `sessionStorage`, IndexedDB or cookies, so a reload, a closed tab or a crash
  still loses it (the editor's leave prompt warns first). A sign-out in another tab does not
  drop unsaved changes: an editor with changes keeps them and opens the same sign-in dialog;
  nothing is saved or published until the user acts. Another account signing in closes the
  page and drops the draft by design, since saving it as that account would be F8.
- **Account switches in other tabs (F8).** Fixed in Phase 3A.1 (ADR 0003): other tabs leave
  the previous user's data at once through a `BroadcastChannel`, and the server refuses any
  request from a tab that shows another user than the session. Data already rendered stays in
  that tab's memory until it navigates; it is never sent to the new account.
- **CSRF and framing are configured in `src/start.ts`.** Start uses exactly the middleware
  listed there. Removing the CSRF entry removes the protection. Unit tests in
  `src/start.test.ts` run the middleware against same-origin, same-site, cross-site,
  foreign-origin, foreign-referer and header-less requests, so removing it or loosening any of
  its options fails them; `e2e/security.spec.ts` checks the same through the built server. The
  Content-Security-Policy is set there too (next section). Static build assets (`/assets/*`)
  are served before request middleware and carry none of these headers; they are scripts,
  styles and fonts, not documents. Behind a proxy, keep these headers; do not let the proxy
  replace them with a looser policy.
- **Content-Security-Policy.** See the next section.
- **Cloud mode and OIDC** are not supported (see `AUTHENTICATION.md`).
- **Demo mode** has no authentication by design. Its workspace cookie is
  `HttpOnly; SameSite=Lax` but not `Secure`, so the demo works over plain HTTP. The
  `sidebar_state` cookie (both modes) is set by browser script and holds only the sidebar's open
  state, so it is not `HttpOnly` either. Run it on
  localhost or a trusted network. A production server runs the demo only when
  `ORVEN_SHOWCASE_MODE=demo` is set explicitly, and then logs a warning at start-up.
- **`vite preview`** is not a hardened production server. Put a real server and TLS in front
  of any deployment.
- **Not tested against a hosted OrvenCMS.** All live checks ran against a local server.

## Login rate limits: deployment matrix

Each side reads `X-Forwarded-For` only from the peers it lists (showcase:
`ORVEN_SHOWCASE_TRUSTED_PROXIES`; OrvenCMS: `ORVEN_TRUSTED_PROXIES` with core ADR 0018, or the
boolean `ORVEN_TRUST_PROXY` before it is merged). The showcase forwards the visitor address it
resolved.

| Showcase list          | OrvenCMS trust                     | Topology                                                       | Bucket OrvenCMS uses                    | Verdict         |
| ---------------------- | ---------------------------------- | -------------------------------------------------------------- | --------------------------------------- | --------------- |
| any                    | none                               | any                                                            | the showcase server: shared by everyone | shared budget   |
| empty                  | the showcase                       | visitors → proxy → showcase                                    | the proxy: shared by everyone           | shared budget   |
| the proxy              | `ORVEN_TRUST_PROXY=true` (pre-#48) | OrvenCMS also reachable by others                              | whatever those clients send             | **spoofable**   |
| the proxy              | the showcase (#48)                 | OrvenCMS also reachable by others                              | those clients' own socket address       | per client      |
| the proxy only         | the showcase                       | visitors → CDN → proxy → showcase                              | the CDN edge                            | shared per edge |
| the CDN ranges + proxy | the showcase                       | visitors → CDN → proxy → showcase                              | the visitor                             | correct         |
| the proxy              | the showcase                       | visitors → one appending proxy → showcase → OrvenCMS (private) | the visitor                             | **correct**     |

The working setup:

1. Every proxy in front of the showcase appends the peer address to `X-Forwarded-For` and is
   listed in `ORVEN_SHOWCASE_TRUSTED_PROXIES`.
2. The showcase reaches OrvenCMS over a private network. OrvenCMS trusts the showcase:
   `ORVEN_TRUSTED_PROXIES=<showcase address>` with #48, `ORVEN_TRUST_PROXY=true` before.
3. Before #48, only the showcase may reach that OrvenCMS port. Otherwise anyone can send a
   forged `X-Forwarded-For` to it.

The per-IP limiter lives in memory per OrvenCMS process until the shared store (core ADR 0019,
#49) is merged, so several OrvenCMS replicas each keep their own budget (ARC-08, D10). The
showcase pre-limit is in memory per showcase process by design.

Topologies, local development, multiple instances and production notes:
[`DEPLOYMENT.md`](DEPLOYMENT.md).

## Content-Security-Policy

`src/lib/csp.ts` builds the policy and `securityHeadersMiddleware` in `src/start.ts` sends it
on every response the showcase server handles, in both modes and on both runtimes (React and
Redact). It is **enforced** by a production build (`vite build`, served by `pnpm start`) and
sent as `Content-Security-Policy-Report-Only` by the Vite dev server, which injects scripts
without a nonce. `frame-ancestors 'none'` and `X-Frame-Options: DENY` are enforced in both.

Each response gets a fresh nonce (128 random bits). The middleware puts it into the request
context; `getRouter` (`src/router.tsx`) passes it to the router as `ssr.nonce`, and TanStack
Router puts it on every script and style it renders: the theme boot script, the hydration data
and the stylesheet links.

| Directive         | Value                              | Why                                                                                                                                      |
| ----------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `default-src`     | `'none'`                           | Anything not listed is refused: frames, workers, audio and video, objects                                                                |
| `script-src`      | `'self' 'nonce-…'`                 | The app's own bundles and the router's inline scripts. No `'unsafe-inline'`, no `'unsafe-eval'`                                          |
| `style-src`       | `'self' 'nonce-…'`                 | The app's stylesheet and nonce-carrying `<style>` elements                                                                               |
| `style-src-attr`  | `'unsafe-inline'`                  | Relaxation, see below                                                                                                                    |
| `img-src`         | `'self' blob:` + API media origins | Demo uploads and favicon; `blob:` previews of files picked for upload; connected mode: the API origin and `ORVEN_SHOWCASE_MEDIA_ORIGINS` |
| `font-src`        | `'self'`                           | Self-hosted @fontsource files. The build keeps fonts as files (`vite.config.ts`), so no `data:`                                          |
| `connect-src`     | `'self'`                           | Server functions. The browser never calls the OrvenCMS API                                                                               |
| `manifest-src`    | `'self'`                           | `manifest.json`                                                                                                                          |
| `base-uri`        | `'none'`                           | No injected `<base>` can redirect relative URLs                                                                                          |
| `form-action`     | `'self'`                           | Forms post to server functions only                                                                                                      |
| `frame-ancestors` | `'none'`                           | Clickjacking                                                                                                                             |
| `object-src`      | `'none'`                           | No plugins (also covered by `default-src`; explicit for scanners)                                                                        |

Responses that are not HTML documents (server-function results, the CSRF 403) get
`default-src 'none'; base-uri 'none'; frame-ancestors 'none'`. A route that sets its own
policy keeps it: `/uploads` sends `default-src 'none'; style-src 'unsafe-inline'; sandbox`, so
an uploaded SVG opened directly cannot run script, and only `frame-ancestors 'none'` is added.
Every response also gets `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.

**The one relaxation: `style-src-attr 'unsafe-inline'`.** Server-rendered HTML carries `style`
attributes (sidebar width variables, virtualized table sizes). Without this, the browser drops
them before hydration and the layout breaks. A style attribute styles one element: it cannot run
script, load a stylesheet or define selectors, so it cannot be used for CSS-selector data
theft. `<style>` elements and stylesheets stay nonce-only. Browsers without `style-src-attr`
fall back to `style-src` and refuse the attributes (layout only, not a security loss).

**What the app changed to fit the policy instead of widening it:**

- Zod probes for `new Function` (its JIT) on the first parse. `src/lib/zod-config.ts` sets
  `jitless`, so the client never calls `Function` and the policy needs no `'unsafe-eval'`.
- Vite inlined small font files as `data:` URLs; `vite.config.ts` keeps fonts as files.

**Not allowed, on purpose.** Markdown content that embeds images from other origins does not
display them (no tracking pixels, no exfiltration through image URLs). A deployment that serves
OrvenCMS media from a CDN or from the API's `ORVEN_PUBLIC_URL` on another origin lists those
origins in `ORVEN_SHOWCASE_MEDIA_ORIGINS` (bare `https://` origins only in production; paths,
wildcards and other schemes are refused at startup).

**Evidence.**

- `src/lib/csp.test.ts`: the exact directive list; no inline or eval script, wildcard or
  `data:`; a nonce or origin with `;` or spaces is refused.
- `src/start.test.ts`: headers per response type, report-only outside production, the uploads
  sandbox kept, and the middleware order.
- `e2e/csp.spec.ts` (demo; React and Redact) against the production build: the policy is
  enforced, every inline script carries the response's nonce, the nonce changes per response;
  an injected inline script, `<style>`, foreign image and foreign `fetch` are refused; shell,
  content list, editor, new entry, media, settings, developer and a 404 page render; the CSRF
  403 carries the headers.
- `e2e/connected/csp.spec.ts`: sign-in and workspace pages carry the policy with the API origin
  in `img-src`; `connected.spec.ts` loads uploaded media from the API under it.
- The `pageErrors` fixture (`e2e/fixtures.ts`) fails **every** E2E test on any CSP violation,
  enforced or report-only, so the whole suite checks that the policy allows what the app does.
- Mutations checked: removing the nonce from the router (4 of 4 CSP tests fail), adding
  `'unsafe-inline'` to `script-src` (3 E2E, 2 unit), re-enabling Zod's JIT probe (3 E2E),
  `img-src *` (1 E2E).

Only Chromium runs the E2E suite; Firefox and Safari are not tested.
