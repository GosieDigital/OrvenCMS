# SDK discovery

What `@orven/sdk` and the OrvenCMS API can actually do, checked against the source in this
repository before any integration code was written. Paths are relative to the repository root.

## Where things live

| Piece                | Location                                                    | Notes                                                                                    |
| -------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| SDK                  | `packages/sdk` (`@orven/sdk` 0.0.1, workspace, unpublished) | `createOrvenClient` in `src/client.ts`, wire types in `src/types.ts`                     |
| HTTP API             | `packages/api/src/routes/*.ts`, `src/app.ts`                | Hono + OpenAPI; errors are RFC 9457 problem+json with a stable `code` (`src/problem.ts`) |
| Content model        | `packages/content/src/library/core-module.ts`               | Content types `page`, `blogPost`, `event`, `siteSettings`                                |
| Rich text            | `packages/content/src/engine/rich-text.ts`                  | Structured JSON (`doc` → paragraph, heading 2–4, quote, flat list; marks; safe links)    |
| Auth and permissions | `packages/auth`, `packages/permissions`, ADR 0007 / 0010    | Bearer tokens (OIDC or local dev JWT); roles owner/admin/editor/viewer                   |

The SDK has no runtime dependencies. Its imports of `@orven/content` and `@orven/gastronomy` are
type-only. The example consumes it with `"@orven/sdk": "link:../../packages/sdk"` and the
`@orven/source` export condition, so no build step is needed (see `SDK-INTEGRATION.md`).

## Status legend

- **Supported and verified**: in the SDK and API, and exercised by this example against a live
  local OrvenCMS server (opt-in live suite and connected e2e, see "Verification").
- **Supported but not yet tested**: in the SDK and API; this example does not exercise it.
- **Partially supported**: some of the capability exists; the gap is named.
- **Backend-only**: exists on the server but not in the SDK.
- **Not supported**: in neither.

## Capability matrix

| Capability          | Status                       | SDK / API evidence                                                                                                                                                                     | In this example                                                                         |
| ------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Client init         | Supported and verified       | `createOrvenClient({ baseUrl, token, fetch, onError, … })`, `packages/sdk/src/client.ts`                                                                                               | `buildOrvenClient`, one client per request (the visitor's session)                      |
| Authentication      | Partially supported          | Bearer `token` (string or function). Cookie sessions: `auth.login/logout/session` + CSRF header, self-hosted admin only. No API keys or delivery tokens                                | Cookie sessions per visitor (Phase 3A). See `AUTHENTICATION.md`                         |
| Workspaces          | Supported and verified       | Organizations: `organizations.list()` (all memberships, `nextCursor: null`), `get`, `create`                                                                                           | Organizations are the workspaces (list, get). `create` not used                         |
| Workspace selection | Supported and verified       | Every org-scoped method takes the organization id; the API answers 404 to non-members. `withScope({ brandId, locationId })` adds brand/location scope headers                          | HTTP-only cookie, accepted only if listed by `organizations.list()`. Brand scope unused |
| Content list        | Supported and verified       | `content.entries.list(org, { contentType, locale, status, brandId, locationId, documentId, limit, cursor })`; `contentType` is required                                                | Per content type, status filter, cursor pages                                           |
| Content retrieve    | Supported and verified       | `content.entries.get(org, id)`                                                                                                                                                         | Editor loader                                                                           |
| Content create      | Supported and verified       | `content.entries.create(org, { contentType, locale, title, slug, data, … })`                                                                                                           | Blog posts with fields; other types title/slug only                                     |
| Content update      | Supported and verified       | `content.entries.update(org, id, { revision, … })`; `revision` required, stale revision → 409                                                                                          | Revision-checked saves, conflict alert                                                  |
| Content delete      | Supported and verified       | `content.entries.delete(org, id)`                                                                                                                                                      | List row action and editor menu                                                         |
| Publishing          | Supported and verified       | `publish(org, id, { revision? })`, `unpublish(org, id)`                                                                                                                                | Publish, publish changes, unpublish                                                     |
| Versions / preview  | Supported but not yet tested | `versions`, `restore`, `preview`, `previewToken`, `delivery.preview`                                                                                                                   | Not used                                                                                |
| Delivery API        | Supported and verified       | `delivery.get/list(org, type, slug, { locale })`, published content only                                                                                                               | Read by the live suite only                                                             |
| Collections         | Not supported                | No collection resource. `kind: 'collection'` on a content type means "many entries", not a curated list                                                                                | Demo only                                                                               |
| Media list          | Supported and verified       | `media.list(org, { limit, cursor })`; no search or type filter                                                                                                                         | Grid, "Load more", cover picker                                                         |
| Media upload        | Supported and verified       | `media.upload(org, { file, fileName, alt, brandId, locationId })` (multipart); 10 MB; JPEG, PNG, WebP, GIF, AVIF, PDF; magic bytes checked (`packages/content/src/service/service.ts`) | Upload with type/size pre-check                                                         |
| Media update        | Supported and verified       | `media.update(org, id, { alt })`                                                                                                                                                       | Alt text dialog                                                                         |
| Media delete        | Supported and verified       | `media.delete(org, id)`; 409 while content uses the file                                                                                                                               | Delete with in-use message                                                              |
| Categories          | Not supported                | No such resource in API or SDK                                                                                                                                                         | Demo only                                                                               |
| Tags                | Not supported                | No such resource in API or SDK                                                                                                                                                         | Demo only                                                                               |
| Users               | Partially supported          | `auth.session()` (current user); `members.list/add/revoke(org)` (memberships). No user directory or profile editing                                                                    | Current user in the header; members not shown                                           |
| Permissions         | Supported and verified       | `access(org)` → roles and permissions; every route checks them on the server (403)                                                                                                     | Disables buttons; the API stays the authority                                           |
| Pagination          | Partially supported          | Cursor pages (`{ data, nextCursor }`), `limit` 1–200. No totals, no offsets                                                                                                            | Infinite queries; overview counts "200+"                                                |
| Filtering / sort    | Partially supported          | Exact-match filters only. No text search. No sort parameter: entries come in id (UUIDv7, creation) order                                                                               | Status filter remote; title filter over loaded rows, labelled as such                   |
| Error handling      | Supported and verified       | `OrvenApiError { status, code, reason, problem }`, `problem.issues[{ path, message }]`, `requestId`, `onError` hook                                                                    | Mapped to field errors and safe messages (`src/server/orven/errors.ts`)                 |

## Discrepancies and gaps found

Status after Phase 3A: items 1–3 are fixed upstream in this repository (see the notes after
each). Items 4 and 5 remain.

1. **SDK README example is wrong.** _Fixed: the README now shows `create(organizationId, input)`,
   and `packages/sdk/src/readme-examples.test.ts` runs its examples._ `packages/sdk/README.md` line 24 shows
   `content.entries.create(organizationId, 'page', input)`. The real signature is
   `create(organizationId, input)` with `contentType` inside `input`.
2. **Media cannot be embedded cross-origin.** The `/media/*` handler in
   `packages/api/src/app.ts` sets `Cross-Origin-Resource-Policy: cross-origin`, but the global
   `secureHeaders()` middleware runs after it and overwrites the header with `same-origin`
   (Hono's `overwrite` defaults to true). Verified with `curl -I` against a local server:
   the response carries `same-origin`, and Chromium blocks the image
   (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`). This example works around it with a same-origin
   image route (`src/routes/orven-media/$.ts`). Suggested upstream fix: skip
   `crossOriginResourcePolicy` for `/media/*`, or pass `overwrite: false` there.
   _Fixed: the API applies `secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })` to
   `GET`/`HEAD /media/*` only (`packages/api/src/app.ts`), with a regression test that fails
   without the fix. The proxy route is removed, and the E2E suite checks that thumbnails and
   covers load straight from the API._
3. **Two different conflicts share one code.** A stale revision and a duplicate slug both answer
   `409` with `code: conflict`, and problem documents do not carry `details`. The example tells
   them apart by the `detail` text (`Slug already in use…`, from
   `packages/database/src/repositories/content.ts`), which is brittle. A distinct code such as
   `slug_taken` would fix it.
   _Fixed: conflict problems carry a stable `reason` (`slug_taken`, `published_slug_taken`,
   `stale_revision`, `media_in_use`, …) and allowlisted `details` (`field`,
   `currentRevision`). `code` stays `conflict`, so existing clients keep working. The SDK
   exposes `OrvenApiError.reason`, and the example maps by reason only._
4. **No totals and no search.** Lists cannot say "37 entries" or search by text, so the example
   counts the first page and filters loaded rows only.
5. **`organizations.list()` takes no cursor** in the SDK; the API returns every membership in
   one page today.

## Verification

| What                                      | How                                                                                          | Result                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------- |
| Source reading                            | Files above                                                                                  | The matrix                            |
| Mocked integration (`pnpm test`)          | Real SDK client over an in-memory fake API (`src/test/fake-orven.ts`)                        | Request shapes and error mapping only |
| Live suite (`pnpm test:live`)             | Sign-in and services against a local OrvenCMS (PostgreSQL 16, self-hosted, password session) | 8/8 passed (Phase 3A)                 |
| Connected e2e (`pnpm test:e2e:connected`) | Production build in a browser against the same local server, React and Redact                | 9/9 passed on each runtime (Phase 3A) |

Nothing here was verified against a hosted or production OrvenCMS deployment. OIDC was not
tested: OrvenCMS has no OIDC sign-in flow for the showcase to use.
