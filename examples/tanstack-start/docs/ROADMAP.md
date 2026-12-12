# Roadmap

Status vocabulary matches the repository: _Fully implemented_, _Foundation created_,
_Prepared_, _Not yet implemented_.

## Where it stands

| Area                                                                                             | Status                                               |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Shell: sidebar, header, workspace switcher, search, breadcrumbs, notifications, theme, user menu | Fully implemented                                    |
| Overview with SQL-computed metrics                                                               | Fully implemented                                    |
| Content list: filters, sort, pagination, selection, bulk actions, columns, search highlight      | Fully implemented                                    |
| Editor: draft, publish, unpublish, schedule, review, validation, recovery, Markdown preview      | Fully implemented                                    |
| Public preview + delivery JSON                                                                   | Fully implemented                                    |
| Media Library with storage port                                                                  | Fully implemented (local-disk adapter only)          |
| Collections, categories, tags, authors, users                                                    | Fully implemented                                    |
| Activity log (infinite, virtualized)                                                             | Fully implemented                                    |
| Developer Tools (one tab per library)                                                            | Fully implemented                                    |
| Settings incl. rebindable shortcuts                                                              | Fully implemented                                    |
| Redact runtime                                                                                   | Prepared (opt-in, e2e-verified, not default)         |
| Authentication and real permissions (visitor sign-in)                                            | Not yet implemented                                  |
| Connected mode: organizations, content CRUD, publishing, media (`@orven/sdk`)                    | Fully implemented (live-tested locally only)         |
| Connected mode: content types other than blog posts                                              | Foundation created (title and slug only)             |
| Connected mode: versions, preview, delivery preview, members                                     | Not yet implemented                                  |
| Example in repository CI (`pnpm check` + demo e2e)                                               | Fully implemented (job added, not yet run on GitHub) |

## Known limitations

- **No authentication:** in demo mode every request is the seeded owner (roles are stored but
  not enforced); in connected mode every request uses the server's `ORVEN_TOKEN`. Do not expose
  the app on a network.
- **Connected mode follows the API's limits:** no search, sort or totals; no collections,
  taxonomy, authors or activity; media lists have no filters. See `SDK-DISCOVERY.md`.
- **Media cross-origin header:** OrvenCMS currently sends `Cross-Origin-Resource-Policy:
same-origin` on `/media/*`, so the example proxies image thumbnails (`/orven-media/*`).
- **Slug vs revision conflicts** are told apart by message text, because the API uses one code.
- **Token lifetime:** an expired `ORVEN_TOKEN` means 401 everywhere until the server restarts
  with a new one.
- **Single process, SQLite:** the database and local-disk storage assume one server
  instance.
- **Scheduling is lazy:** there is no background worker. Due entries are promoted to
  published on the next read that could show them (`promoteDueScheduled`). A webhook or cache
  purge at the exact time would need a job runner.
- **No Node server bundle:** `pnpm start` runs `vite preview`, which does SSR but is not a
  hardened production server. Adding the Nitro Vite plugin would produce `.output/`.
- **Bundle size:** the client entry chunk is about 230 kB gzipped. Route-level code splitting
  (`autoCodeSplitting`) and lazy-loading the developer tabs would cut it.
- **Search** is SQL `LIKE` over title, slug, excerpt and author, with no ranking or stemming.
- **Images:** uploads are stored as-is, with no resizing, formats or focal points.
- **jsdom and popovers:** UI SDK renders dialogs as native popovers. jsdom does not implement
  `:popover-open`, so component tests query open dialogs with `hidden: true`. Real visibility
  and focus are covered by Playwright.

## Next, in priority order

1. **Upstream fixes in OrvenCMS** (reported, not changed here): keep
   `Cross-Origin-Resource-Policy: cross-origin` on `/media/*`; a distinct problem code for
   duplicate slugs; fix the `entries.create` example in `packages/sdk/README.md`. Then drop
   the `/orven-media` proxy and the message-text check.
2. **Visitor authentication in connected mode.** Per-user OrvenCMS sessions (OIDC, or local
   cookie sessions with CSRF) instead of one server token, so content is attributed to the
   person editing.
3. **Connected editor depth.** Version history and restore (`versions`, `restore`), draft
   preview through `previewToken` and `delivery.preview`, fields of `page` and `event`, and
   abortable requests (`AbortSignal` through server functions).
4. **Scheduled publishing as a job.** Replace lazy promotion with a job runner, so publishing
   triggers webhooks and cache purges on time.
5. **Production serving.** The Nitro plugin for a Node or container build, health checks, and
   structured logs.
6. **Performance.** Route-level code splitting, and image derivatives behind the storage port
   (S3 or R2 adapter).
7. **Editor depth (demo).** Version history and diff (the activity log already records changes),
   autosave to the server, inline media upload from the editor, and localization.
8. **Search.** SQLite FTS5 with ranking, then the OrvenCMS search API once available.
9. **Redact by default?** Re-evaluate when Redact reaches 1.0. Run `pnpm test:e2e:redact` in
   CI first.
10. **Quality gates.** The CI job runs `pnpm check` and the demo e2e on React. Next: the Redact
    e2e run, a connected e2e job with an OrvenCMS service container, and axe-core checks.
