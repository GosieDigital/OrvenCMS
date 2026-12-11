# Roadmap

Status vocabulary matches the repository: _Fully implemented_, _Foundation created_,
_Prepared_, _Not yet implemented_.

## Where it stands

| Area                                                                                             | Status                                       |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Shell: sidebar, header, workspace switcher, search, breadcrumbs, notifications, theme, user menu | Fully implemented                            |
| Overview with SQL-computed metrics                                                               | Fully implemented                            |
| Content list: filters, sort, pagination, selection, bulk actions, columns, search highlight      | Fully implemented                            |
| Editor: draft, publish, unpublish, schedule, review, validation, recovery, Markdown preview      | Fully implemented                            |
| Public preview + delivery JSON                                                                   | Fully implemented                            |
| Media Library with storage port                                                                  | Fully implemented (local-disk adapter only)  |
| Collections, categories, tags, authors, users                                                    | Fully implemented                            |
| Activity log (infinite, virtualized)                                                             | Fully implemented                            |
| Developer Tools (one tab per library)                                                            | Fully implemented                            |
| Settings incl. rebindable shortcuts                                                              | Fully implemented                            |
| Redact runtime                                                                                   | Prepared (opt-in, e2e-verified, not default) |
| Authentication and real permissions                                                              | Not yet implemented                          |
| Connection to the OrvenCMS API (`@orven/sdk`)                                                    | Not yet implemented                          |

## Known limitations

- **No authentication:** every request is the seeded owner. Roles are stored and edited but
  not enforced. Do not expose the app on a network.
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

1. **Connect to the OrvenCMS API.** Replace `SqliteCmsRepository` with an adapter over
   `@orven/sdk`, so this UI manages a real OrvenCMS deployment. The repository port and
   services are shaped for this.
2. **Authentication and authorization.** Sign-in via the OrvenCMS auth adapters (OIDC or
   local), with server-side role checks in every service and CSRF for cookie sessions.
3. **Scheduled publishing as a job.** Replace lazy promotion with a job runner, so publishing
   triggers webhooks and cache purges on time.
4. **Production serving.** The Nitro plugin for a Node or container build, health checks, and
   structured logs.
5. **Performance.** Route-level code splitting, and image derivatives behind the storage port
   (S3 or R2 adapter).
6. **Editor depth.** Version history and diff (the activity log already records changes),
   autosave to the server, inline media upload from the editor, and localization.
7. **Search.** SQLite FTS5 with ranking, then the OrvenCMS search API once available.
8. **Redact by default?** Re-evaluate when Redact reaches 1.0. Run `pnpm test:e2e:redact` in
   CI first.
9. **Quality gates.** Add the example to repository CI (unit, e2e on both runtimes, and
   axe-core accessibility checks in Playwright).
