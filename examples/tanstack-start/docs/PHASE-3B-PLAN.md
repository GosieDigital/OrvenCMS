# Phase 3B: implementation plan

Status: _Prepared_. Nothing here is implemented yet. Facts about the API were checked against
the source on 2026-12-12 (`packages/content/src/service/service.ts`, `packages/api/src/routes`,
`packages/sdk/src/client.ts`). Upstream gaps are marked **U** and must not be faked in the
showcase (`docs/SDK-DISCOVERY.md` rule).

## 1. Version history and restore

### What OrvenCMS does today

- **Versions are publish snapshots.** Each publish stores a version (`revision`, title, slug,
  template, schema version, `publishedBy`, `publishedAt`). Draft saves create no version.
  `GET …/entries/{id}/versions` lists them newest first. The list has metadata only, not
  `data`. There is no endpoint to read one version's data.
- **Restore** (`POST …/versions/{revision}/restore`) copies that version into the **draft** and
  advances the revision. It needs `content:update` (and fine-grained field access for the
  changed fields). It validates the old data against the current schema and checks that
  references still exist. Archived entries refuse. It does not publish. Publishing the
  restored draft is a separate step that needs `content:publish`.
- **No expected-revision on restore.** Entry restore takes no `revision`, so it overwrites a
  draft someone else saved meanwhile without a conflict. Dish restore does take `If-Match`.
- **Publishing advances the revision** (DB-01), so version numbers are not draft revisions.
- **Retention.** Versions are kept forever and listed without a limit.
- **Audit.** `publishedBy`/`publishedAt` on versions and `updatedBy` on the entry are the only
  trail. There is no audit log of restores or deletes.

### Showcase design

- A "History" panel in the entry editor lists versions (revision, publisher, time, title).
  Read-only for users without `content:update`.
- "Restore into draft" asks for confirmation and states what happens: the current draft is
  replaced, the live version is unchanged until published.
- **Concurrency.** Until U1 lands, the showcase must not restore blindly. It reloads the entry
  just before the restore and refuses if the revision differs from the one the editor holds
  ("Someone else changed this entry"). There is still a race between that check and the
  restore. The UI says so, and the plan removes it with U1.
- An unsaved local draft blocks restore (the editor's existing unsaved-changes guard).
- After restore, the editor loads the returned entry (new revision) and the stale-revision rule
  applies to the next save.
- **No diff view** until U2, because version data cannot be read.

### Upstream (U)

- **U1** `revision` (or `If-Match`) on entry restore, answering `409 stale_revision` like save
  and publish. Additive. The SDK gets an optional `options` argument (non-breaking).
- **U2** `GET …/versions/{revision}` with `data`, for diff and preview of old versions.
- **U3** a retention policy (keep the last N versions or the last N days, never the current
  published one) and an audit event for restore and delete.

### Tests

Unit (fake API: list, restore, stale check), live (publish twice, restore the first, publish,
delivery serves the restored content), E2E (history panel, viewer sees no restore button,
restore after another tab saved shows the conflict).

## 2. Draft preview

### What OrvenCMS does today

- `content.entries.preview(org, id)`: authenticated draft with resolved references. It needs
  the caller's own session and read access.
- `content.entries.previewToken(org, id)`: a signed token naming the entry, organization and
  **issuing user**, valid for `ORVEN_PREVIEW_TTL_MINUTES` (default 30, at most 1440), signed
  with `ORVEN_PREVIEW_SECRET`. The response has `token`, `url` and `expiresAt`.
- `delivery.preview(token)`: `GET /preview?token=…` with no session. It re-checks that the issuing
  user still has access (revoking a role revokes outstanding links). It answers with
  `Cache-Control: no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`.
- Delivery (`delivery.get`) serves published snapshots only.

### Showcase design

- **In-app preview** (signed-in editor): a "Preview" tab renders the draft through
  `content.entries.preview` with the editor's own session. No token is needed.
- **Shareable preview link** for people without an account: a server function creates a token
  and returns a showcase URL `/preview/<token>`. That route renders the draft through
  `delivery.preview(token)` on the server.
  - Token expiry is shown next to the link. Each click on "Copy link" creates a new token.
  - The route sends `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy:
no-referrer` and `frame-ancestors 'none'`, and renders a visible "Draft preview" banner.
  - The token travels in the path, not the query string, and is never logged. Request logs
    record the route as `/preview/:token` with the value redacted.
  - Expired or revoked tokens show a neutral "This preview link has expired" page (no detail
    about why).
  - The page never mixes published and draft data: it renders only what `delivery.preview`
    returns, and links inside it go to published pages.
- Scope: a token is for one entry. It is a bearer link: anyone who has it can read that draft
  until it expires. The UI says so.

### Upstream (U)

- **U4** optional token revocation (today only expiry or a role change ends a link), and an
  optional shorter TTL chosen per link.

### Tests

Unit (route headers, redaction, expired token page), live (the token works, and stops working
after the issuer's role is removed), E2E (link opens without a session; a published page does not show draft content).

## 3. Page editor

`page` has a `layout` dynamic zone (at most 100 blocks), an `seo` component and the templates
`standard` and `landing`. The gastronomy module adds blocks that reference dishes, locations
and brands.

- **Model**: an ordered list of blocks, each edited with a form generated from the registry's
  block schema (`content.schema`). Unknown block types are kept and shown read-only, like the
  blog editor keeps unknown fields.
- **Operations**: add (block picker filtered by the type's allowed blocks), reorder (keyboard
  first: move up/down buttons and shortcuts; drag only if a sortable library is added, which is
  a new dependency to audit), duplicate, remove, collapse. Dish, location and brand references
  use a picker backed by the gastronomy API, never free-text ids.
- **Saving**: the whole `layout` is saved with the revision, like the blog editor. Stale saves
  answer `409 stale_revision`. Deleting a referenced dish elsewhere answers
  `409 reference_conflict` there, not here.
- **Templates**: a select limited to the type's templates.
- **Preview**: section 2's in-app preview.
- **Limits**: block counts and field limits come from the schema; the server re-validates.
- **Tests**: unit (block form mapping, unknown-block round-trip), live (create, reorder,
  publish, delivery order), E2E (keyboard reorder, axe on the editor).

## 4. Event editor

`event` has `startsAt` (required) and `endsAt`, both ISO 8601 with offset, `image`,
`description` (rich text), `ticketUrl` and `seo`.

- **Time zones**: the form edits a local date and time plus an explicit IANA time zone (default:
  the organization or location setting if available, else the browser's). It sends ISO with
  offset. Display uses the stored offset, never the viewer's zone silently.
- **Rules**: `endsAt` after `startsAt` is checked in the form. The API does not check it
  (**U5**: add the rule to the content type so other clients get it too).
- **Ticket URL**: the API's safe-URL rule (http/https) applies; the form shows its message.
- **List**: upcoming and past filters are client-side over the loaded page until the API
  offers a date filter (**U6**: filter and sort by a date field in `entries.list`).
- **Tests**: unit (zone conversion across DST), live (round-trip of offsets), E2E.

## 5. Request cancellation (AbortSignal)

Verified on 2026-12-12 with a temporary probe route (removed afterwards), on
`@tanstack/react-start` 1.170.x:

- **Client**: `serverFn({ data, signal })` passes the signal to `fetch`. Aborting cancels the
  browser request. Router loaders and TanStack Query pass their own signals.
- **Server**: the handler context has no `signal`. `getRequest().signal` (from
  `@tanstack/react-start/server`) **aborted under `vite dev`**, but **did not abort under
  `vite preview`** (the probe completed after 3 s although the client had gone). Server-side
  cancellation depends on the server adapter.

Design:

- Pass `signal` from queries to read server functions (search-as-you-type, list paging,
  pickers). This cancels the browser request on every adapter.
- On the server, give the per-request SDK client a `fetch` that adds `getRequest().signal`
  (combined with any signal of its own through `AbortSignal.any`). The SDK already accepts an
  injected `fetch`, and the client is per request, so **no SDK change** is needed.
- **Only for reads.** Never abort writes on the server: OrvenCMS may already have committed,
  and an aborted response would turn a success into an unknown state. Writes keep running and
  the UI shows the result when it arrives.
- **Verify on the production server.** `vite preview` is not it. Before relying on server-side
  cancellation, choose the deployment adapter (Nitro node server or similar) and repeat the
  probe there. Until then, treat server cancellation as best effort.
- Tests: unit (the injected fetch receives the signal), E2E (typing fast cancels earlier
  searches; no stale results shown).

## 6. Accessibility testing with axe-core

- Add `@axe-core/playwright` as a dev dependency of the showcase (a new dependency: run
  `pnpm audit` and record the result in `SECURITY.md`).
- A fixture that runs `new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a',
'wcag21aa', 'wcag22aa'])` and fails on any violation.
- Pages: sign-in, dashboard, content list, blog editor, page editor, event editor, media,
  history panel, preview page, in demo and connected mode, light and dark theme.
- States: open dialogs, menus, the command palette, validation errors and toasts, because many
  violations only appear there.
- Known exceptions are listed in the test with a reason and an issue link, never silenced
  globally.
- axe finds roughly a third of WCAG problems. Keep the manual keyboard and screen reader checks
  in `DESIGN-SYSTEM.md`.

## Order and size

1. axe-core baseline on existing pages (small; finds issues before new UI is built).
2. In-app preview and preview links (medium).
3. Version history with the pre-restore check (medium); switch to U1 when it lands.
4. Event editor (medium).
5. Page editor (large).
6. Read cancellation (small), after the production adapter is chosen.

Remediation items from `PHASE-3A-REMEDIATION.md` S5 and S3 should land before the editors
grow, because both concern saving.
