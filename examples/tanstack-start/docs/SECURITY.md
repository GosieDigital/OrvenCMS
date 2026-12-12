# Security

The security review for the showcase, covering both modes. The example is a reference UI for a
trusted operator. It is not a hardened multi-user deployment (see "Not covered").

## Boundaries

| Boundary                   | Rule                                                                                                                                                                                                                                        | Where                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Browser → showcase server  | Only server functions and two file routes. Every input is Zod-validated. Server functions are same-origin only: Start's default CSRF middleware checks `Sec-Fetch-Site`, `Origin` or `Referer` (used because the app has no `src/start.ts`) | `src/server/functions/*`            |
| Mode selection             | Environment only (`ORVEN_SHOWCASE_MODE`). Demo services and the SQLite connection throw in connected mode, and connected services throw in demo mode                                                                                        | `src/server/config.server.ts`       |
| Showcase server → OrvenCMS | One SDK client with a bearer token from the environment. The token is read at request time and never serialized                                                                                                                             | `src/server/orven/client.server.ts` |
| Workspace (organization)   | Cookie value accepted only if `organizations.list()` contains it. OrvenCMS enforces membership (404) and permissions (403) on every call                                                                                                    | `selectOrvenContext`, OrvenCMS API  |
| Server-only code           | Files ending in `.server.ts`, which Start's import protection keeps out of the client. A build check found no SDK code and no token in `dist/client`                                                                                        | build output                        |

## Review

- **Secrets.** `ORVEN_TOKEN` is never echoed: config errors name variables but not values
  (unit-tested), SDK error logs contain method, path, status, code and request id only
  (unit-tested with a spy), and client-facing errors are generic for network failures
  (`toServiceFailure`, unit-tested). `.env*` stays git-ignored.
- **Workspace authorization.** A forged organization cookie falls back to a legitimate
  membership and nothing is requested from the foreign organization (mocked integration test).
  Cross-organization reads and deletes by known id are refused by the API (mocked integration
  test; live API behaviour per `packages/api`).
- **Ownership.** OrvenCMS has no per-entry ownership. Permissions are per role and
  organization, and they are enforced by the API, not by the showcase.
- **Validation.** Zod at the RPC edge (shape and size), Zod in the services (content rules
  mirrored from the content type definition), and the OrvenCMS server validates again. Server
  issues become field errors.
- **Uploads.** Type allow-list and 10 MB limit are checked in the browser and on the showcase
  server before anything is sent. OrvenCMS repeats both and checks magic bytes. SVG is not
  accepted.
- **Media previews.** `/orven-media/*` accepts only `<uuid>/<uuid>.<image extension>`. It
  fetches from the configured server without credentials, with redirects refused, and serves
  image types only with `Content-Security-Policy: default-src 'none'; sandbox` and
  `nosniff`. It cannot be used to reach other hosts.
- **Markdown and rich text.** Markdown renders through `@tanstack/markdown` without raw HTML.
  Links stored as rich text must pass the same safe-URL rule as the server (`http(s)://`,
  `mailto:`, `tel:`, root-relative `/path` and `#anchor`; no whitespace or control characters,
  at most 2,048 characters). Unsafe links block the save.
- **URLs.** `ORVEN_API_URL` must be http(s) and is fixed at startup, so requests never go to a
  host chosen by the browser.
- **Errors.** OrvenCMS `detail` messages are shown because the API exposes only expected,
  client-safe errors (`packages/api/src/problem.ts`). Everything else becomes a generic message.
- **Devtools.** Dev builds only. The Query devtools show cached data, which never contains the
  token.

## Dependency audit

`pnpm audit`, run on 2026-12-12:

| Project                   | Result                                                                                                                                                                                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository root           | No known vulnerabilities                                                                                                                                                                                                                                                                |
| `examples/tanstack-start` | 1 moderate: GHSA-67mh-4wv8-2f99 in `esbuild <=0.24.2`, reached only through `drizzle-kit > @esbuild-kit/esm-loader` (dev dependency). The advisory concerns esbuild's dev server, which drizzle-kit does not start. Not upgraded blindly; revisit when drizzle-kit drops `@esbuild-kit` |

## Not covered

- **No visitor authentication** in either mode. In connected mode everyone who reaches the
  server acts with `ORVEN_TOKEN`. Bind to localhost or a trusted network and use a
  least-privilege token. See `AUTHENTICATION.md`.
- **Cookies** are `HttpOnly`, `SameSite=Lax` and not `Secure`, because the example is served
  over plain http locally. Behind https, add `secure: true`.
- **`vite preview`** is not a hardened production server, and there is no rate limiting.
