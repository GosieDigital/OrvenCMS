# Security

The security review for the showcase, covering both modes (updated for Phase 3A). Passing tests
do not make the app secure: this page lists what was checked, how, and what is still open.
Authentication details are in `AUTHENTICATION.md`.

## Boundaries

| Boundary                   | Rule                                                                                                                                                                                                                          | Where                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Browser → showcase server  | Only server functions and one file route (`/uploads/*`, demo). Every input is Zod-validated. Start's default CSRF middleware rejects server-function calls that are not same-origin (`Sec-Fetch-Site`, `Origin` or `Referer`) | `src/server/functions/*`                               |
| Mode selection             | Environment only (`ORVEN_SHOWCASE_MODE`). Demo services and the SQLite connection throw in connected mode, and connected services throw in demo mode                                                                          | `src/server/config.server.ts`                          |
| Identity (connected)       | Each visitor's own OrvenCMS session. No shared token: `ORVEN_TOKEN` is a configuration error                                                                                                                                  | `src/server/orven/auth.server.ts`, `session.server.ts` |
| Showcase server → OrvenCMS | One SDK client per request, carrying that visitor's session cookie and CSRF token. Nothing is cached across requests                                                                                                          | `src/server/orven/client.server.ts`                    |
| Organization               | The cookie is a preference, accepted only if the signed-in user's `organizations.list()` contains it. OrvenCMS enforces membership (404) and permissions (403) on every call                                                  | `selectOrvenContext`, OrvenCMS API                     |
| Server-only code           | Files ending in `.server.ts`, which Start's import protection keeps out of the client                                                                                                                                         | build output                                           |

## Review (Phase 3A)

| Area                   | Finding                                                                                                                                                                                                                                                | Evidence                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Shared identity        | Removed. Every API call carries the signed-in user's session. Two users get their own organizations and permissions                                                                                                                                    | mocked integration test (two users); live E2E (owner and viewer)       |
| Session token custody  | Stored in an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie on the showcase origin. Not in responses, the query cache, `localStorage`, `sessionStorage` or logs                                                                                     | E2E asserts cookie flags and empty storage; unit test with a log spy   |
| Session fixation       | Signing in ends the previous session in the browser and issues a new one. OrvenCMS creates the token, so the showcase cannot be handed a chosen one                                                                                                    | unit tests; E2E                                                        |
| Expiry and revocation  | OrvenCMS decides. A 401 clears the cookie and redirects to sign-in, from SSR, queries and mutations alike. Sign-out revokes on the server, and a replayed old cookie gets 401                                                                          | E2E: revoke during a page load and during an editor save; replay check |
| CSRF                   | Browser → showcase: Start's middleware (verified in source to cover every server function, GET included). Showcase → OrvenCMS: `X-Orven-CSRF` on unsafe methods only. A forged CSRF token cannot sign a user out                                       | source review; mocked test; live test                                  |
| Open redirects         | `safeRedirect` accepts same-origin paths only                                                                                                                                                                                                          | unit tests; E2E with `//evil.example`                                  |
| Organization switching | A forged or foreign organization cookie falls back to a real membership. Nothing is requested from the foreign organization                                                                                                                            | mocked integration test; E2E with a forged cookie                      |
| Authorization          | Disabled buttons are convenience only. A viewer's direct API write with their own session gets 403                                                                                                                                                     | E2E                                                                    |
| Error messages         | Conflicts map by the API's stable `reason`, never by message text. Network failures become generic messages. OrvenCMS `detail` is shown only for problems the API exposes (non-5xx)                                                                    | unit tests                                                             |
| Secrets in logs        | SDK error logs contain method, path, status, code and request id only. Config errors name variables, not values. Sign-in failures never echo the password                                                                                              | unit tests with spies                                                  |
| Client bundle          | A scan of `dist/client` found no SDK client code, no cookie names, no CSRF header and none of the local test credentials                                                                                                                               | manual scan after `pnpm build` (2026-12-12)                            |
| Media                  | Previews load directly from the API. The API now sends `Cross-Origin-Resource-Policy: cross-origin` on `GET /media/*` only, and every other route keeps `same-origin` and the other security headers. The showcase's `/orven-media/*` proxy is removed | API regression test; live `curl`; E2E checks the images load           |
| Uploads                | Type allow-list and the 10 MB limit are checked in the browser and on the showcase server. OrvenCMS repeats both and checks magic bytes. SVG is not accepted                                                                                           | unit tests                                                             |
| Markdown and rich text | Rendered without raw HTML. Stored links must pass the server's safe-URL rule                                                                                                                                                                           | unit tests                                                             |
| `ORVEN_API_URL`        | http(s), fixed at startup. The browser never chooses a host                                                                                                                                                                                            | unit tests                                                             |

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
- **Login rate limits** are per client IP in OrvenCMS. Unless OrvenCMS runs with
  `ORVEN_TRUST_PROXY=true`, all visitors share the showcase server's budget, so one person
  guessing passwords can lock everyone out of signing in for 15 minutes. The showcase adds no
  limits of its own. Account lockout (10 failures) still applies per account.
- **Forwarded addresses.** With `ORVEN_SHOWCASE_TRUST_PROXY=true`, the showcase trusts the
  right-most `X-Forwarded-For` entry. Enable it only behind a proxy that sets that header, or
  clients can choose their own rate-limit bucket.
- **Organization preference cookie.** It is not signed. A sibling subdomain could set it
  (cookie tossing), but it can only choose among the user's own memberships.
- **Cloud mode and OIDC** are not supported (see `AUTHENTICATION.md`).
- **Demo mode** has no authentication by design. Its workspace and sidebar cookies are
  `HttpOnly; SameSite=Lax` but not `Secure`, so the demo works over plain HTTP. Run it on
  localhost or a trusted network.
- **`vite preview`** is not a hardened production server. Put a real server and TLS in front
  of any deployment.
- **Not tested against a hosted OrvenCMS.** All live checks ran against a local server.
