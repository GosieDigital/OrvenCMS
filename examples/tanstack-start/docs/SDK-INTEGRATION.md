# SDK integration

How the showcase talks to a real OrvenCMS server. Read `SDK-DISCOVERY.md` for what the SDK and
API can do; this page covers how the example uses it.

## Running it

1. Start an OrvenCMS server from the repository root (`pnpm infra:up`, `pnpm db:migrate`,
   `pnpm db:seed`, then `pnpm dev`). Its default port is 3000, the same as the showcase, so set
   `ORVEN_PORT=4000` in the server's `.env`. The examples below assume port 4000.
   The server must run in self-hosted mode (`ORVEN_DEPLOYMENT_MODE=self-hosted`), because the
   showcase signs people in with OrvenCMS password sessions. To let OrvenCMS rate-limit logins
   per visitor rather than per showcase server, let it trust the showcase as a proxy
   (`ORVEN_TRUST_PROXY=true` today; `ORVEN_TRUSTED_PROXIES=<showcase address>` once core ADR 0018
   is merged). See `DEPLOYMENT.md`.
2. Have an account: the owner from the OrvenCMS setup wizard, or one created with
   `pnpm --filter @orven/server admin grant-owner --email … --organization …`. Members added in
   the admin app work too.
3. Start the showcase in connected mode, from `examples/tanstack-start`, and sign in at
   http://localhost:3000/sign-in:

```bash
ORVEN_SHOWCASE_MODE=connected ORVEN_API_URL=http://localhost:4000 pnpm dev
```

| Variable                               | Required  | Meaning                                                                                                                                  |
| -------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `ORVEN_SHOWCASE_MODE`                  | prod      | `demo` or `connected`. Defaults to `demo` only in development; production refuses to start without it                                    |
| `ORVEN_API_URL`                        | connected | API base URL without `/v1`, http(s) only                                                                                                 |
| `ORVEN_SHOWCASE_COOKIE_SECURE`         | no        | `true` (default): `__Host-` + `Secure` session cookie; `false` only for plain HTTP off localhost, refused in production (HTTPS required) |
| `ORVEN_SHOWCASE_TRUSTED_PROXIES`       | no        | Proxies (IPs, CIDR ranges) whose `X-Forwarded-For` is read; empty by default                                                             |
| `ORVEN_SHOWCASE_MEDIA_ORIGINS`         | no        | Extra origins OrvenCMS media is served from (CSP `img-src`); the API origin is always allowed                                            |
| `ORVEN_SHOWCASE_SIGNIN_LIMIT`          | no        | Failed sign-ins per visitor and window before the showcase refuses (default 5)                                                           |
| `ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS` | no        | Pre-limit window in seconds (default 900)                                                                                                |
| `ORVEN_ORGANIZATION_ID`                | no        | Organization to open first (UUID); otherwise the first membership                                                                        |
| `ORVEN_LOCALE`                         | no        | Content locale (`de`, `en-GB`); otherwise the organization's default locale                                                              |

Invalid settings stop the server with a list of problems that names each variable and never
echoes its value (`src/server/config.server.ts`).

`ORVEN_TOKEN` is no longer accepted: setting it stops the server with an explanation. Sign-in,
sessions and their limits are described in `AUTHENTICATION.md`.

## Decision record: one SDK client behind server functions

**Status:** accepted for this example.

**Context.** The demo was built around a `CmsRepository` port with a SQLite adapter, and the
roadmap planned an SDK adapter behind the same port. Discovery showed the two models differ:
OrvenCMS has no collections, categories, tags, authors, activity log, search, sort or totals.
Its content is typed (`page`, `blogPost`, …) with rich text bodies, and every update needs a
revision.

**Decision.**

1. **No `CmsRepository` adapter over the SDK.** It would have to fake or silently drop most of
   the port. Connected mode gets its own small service layer
   (`src/server/orven/orven.service.ts`) that calls the SDK directly and exposes only what
   exists.
2. **One client path, on the server.** `createOrvenClient` is called once per request
   (`getRequestOrvenClient()` in `client.server.ts`) with that visitor's OrvenCMS session
   (Phase 3A; before, one process-wide client used a shared token). No second HTTP client, no
   wrapper that re-implements SDK methods, no own authentication. The SDK's `OrvenApiError` is mapped to the example's `ServiceResult` in one
   place (`src/server/orven/errors.ts`).
3. **The mode is server configuration.** `ORVEN_SHOWCASE_MODE` selects the data source; no
   request, cookie or parameter can switch it. Demo services and the SQLite connection throw
   `WrongModeError` in connected mode, and connected services throw it in demo mode.
4. **Separate routes per mode.** Connected pages live under `/orven/*`. The `_app` layout
   redirects between demo and connected routes. The shell, palette, overview and settings
   branch on `shell.mode`.
5. **Organizations are the workspaces.** The selection is an HTTP-only cookie, accepted only
   when `organizations.list()` (computed by the server for the signed-in user) contains it.

**Consequences.** The demo is unchanged and still needs no credentials. Connected mode shows
fewer features, and every one of them is real. Supporting another field type or content type
means extending `content-mapping.ts`, not a generic port.

## Layers

```
routes/_app/orven/*  components/orven/*      UI (Query, Table, Form, Virtual, Pacer, Hotkeys)
        │  lib/queries.ts (orven*Query) · server functions
        ▼
server/functions/orven.functions.ts          Zod input, resolves the OrvenContext, maps errors
        ▼
server/orven/orven.service.ts                Use cases: list, save (create/update/publish), media
server/orven/content-mapping.ts              blogPost data ⇄ editor draft; keeps unknown fields
lib/rich-text.ts                             Markdown ⇄ OrvenCMS rich text, reports what can't map
        ▼
server/orven/auth.server.ts                  sign-in/out through auth.login/logout
server/orven/session.server.ts               the visitor's OrvenCMS session in an HttpOnly cookie
server/orven/client.server.ts                createOrvenClient per request (session), organization resolution
        ▼
@orven/sdk  →  OrvenCMS HTTP API
```

`lib/orven.ts` holds client-safe types (type-only re-exports of the SDK) and Zod schemas, so
browser bundles never contain the SDK or session data. A build check confirmed that no SDK code
appears in `dist/client`.

## Content

- **Content types** come from `content.schema()` on every request. The API marks the schema
  as private to the user, so the showcase does not share it across visitors. The editor handles
  `blogPost` in full when its definition has a `richText` body. For every other type it edits
  only title and slug.
- **Fields.** `excerpt`, `body`, `coverImage` (`{ id }`) and `seo.metaTitle` /
  `seo.metaDescription` are edited. Everything else in `data` (`related`, `seo.canonicalUrl`,
  `seo.noIndex`, layouts, …) is sent back unchanged and listed in the editor as "Kept as stored".
- **Body.** The editor is Markdown. `markdownToRichText` supports paragraphs, `##`–`####`
  headings, quotes, flat lists, bold, italic, inline code and links (same safe-URL rule as the
  server). It refuses `#` headings, code blocks, tables, images, HTML, nested lists and unsafe
  links with a field error, so nothing is silently dropped. If a stored body uses formatting
  Markdown cannot express (underline), the body is shown read-only and saving leaves it as is.
- **Saving.** Updates send `revision`. A stale revision (`reason: stale_revision`) shows a
  conflict alert. Duplicate slugs (`slug_taken`, `published_slug_taken`) and 422 `issues` land
  on the matching form field (`draftFieldName`). Conflicts map by the API's `reason`, never by
  message text. "Publish" saves,
  then publishes that revision.
- **Lists.** `/orven/content?type=blogPost&status=published`. Cursor pages load as you scroll
  (TanStack Virtual decides when). The title filter is Pacer-debounced and filters loaded rows
  only, because the API has no text search.

## Media

List (cursor), upload, alt text, delete. Type and size are checked in the browser, again on the
showcase server, and again by OrvenCMS (which also checks magic bytes). Deleting a file that an
entry uses answers 409 (`media_in_use`) and shows "An entry still uses this file". Thumbnails
and covers load directly from OrvenCMS (`/media/*`), which sends
`Cross-Origin-Resource-Policy: cross-origin` for public media since Phase 3A. The earlier
`/orven-media/*` proxy was removed after the E2E suite confirmed that direct images load.

## Query keys and caching

All connected keys start with `['orven', organizationId]` (`qk.orven.*`), so switching
organization never mixes data. On every switch, the cached queries are dropped and the shell is
refetched in place. When a session ends, the whole cache is cleared. Saves write the
entry into its detail key and invalidate the list and overview keys. Reads retry once; a
sign-in redirect is never retried. There are no optimistic updates in connected mode,
because the server decides revisions, slugs and publication state.

## Tests

| Suite                                                             | Proves                                                               | Needs                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm test` (`config.server`, `errors`, `content-mapping`)        | Config parsing, error mapping, field mapping                         | nothing                                                                                                     |
| `pnpm test` (`session.server`, `auth.server`, `session-redirect`) | Cookie format, sign-in/out, safe redirects                           | nothing                                                                                                     |
| `pnpm test` (`orven.service.test.ts`)                             | Services + real SDK client against a fake API with sessions and CSRF | nothing                                                                                                     |
| `pnpm test:live`                                                  | Sign-in and the services against a real server                       | `ORVEN_LIVE_API_URL`, `ORVEN_LIVE_EMAIL`, `ORVEN_LIVE_PASSWORD`                                             |
| `pnpm test:e2e:connected` (`:redact`)                             | Sign-in, sessions and the UI end to end against a real server        | `ORVEN_E2E_API_URL`, `ORVEN_E2E_EMAIL`, `ORVEN_E2E_PASSWORD`; optional `ORVEN_E2E_VIEWER_EMAIL`/`_PASSWORD` |

The live suite and the connected e2e suite create and delete their own data. They refuse any
host other than localhost (the live suite allows it with `ORVEN_LIVE_ALLOW_REMOTE=1`). Never
point them at production. A passing mocked suite says nothing about a live server.
