# Roadmap

Status vocabulary matches the repository: _Fully implemented_, _Foundation created_,
_Prepared_, _Not yet implemented_.

## Where it stands

| Area                                                                                             | Status                                                               |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Shell: sidebar, header, workspace switcher, search, breadcrumbs, notifications, theme, user menu | Fully implemented                                                    |
| Overview with SQL-computed metrics                                                               | Fully implemented                                                    |
| Content list: filters, sort, pagination, selection, bulk actions, columns, search highlight      | Fully implemented                                                    |
| Editor: draft, publish, unpublish, schedule, review, validation, recovery, Markdown preview      | Fully implemented                                                    |
| Public preview + delivery JSON                                                                   | Fully implemented                                                    |
| Media Library with storage port                                                                  | Fully implemented (local-disk adapter only)                          |
| Collections, categories, tags, authors, users                                                    | Fully implemented                                                    |
| Activity log (infinite, virtualized)                                                             | Fully implemented                                                    |
| Developer Tools (one tab per library)                                                            | Fully implemented                                                    |
| Settings incl. rebindable shortcuts                                                              | Fully implemented                                                    |
| Redact runtime                                                                                   | Prepared (opt-in, e2e-verified, not default)                         |
| Connected mode: per-user sign-in over OrvenCMS password sessions (BFF), permissions per user     | Fully implemented (self-hosted mode; live-tested locally only)       |
| Connected mode: OIDC sign-in (cloud mode)                                                        | Not yet implemented (needs an OrvenCMS login flow)                   |
| Demo mode: authentication                                                                        | Not yet implemented (by design: one seeded owner)                    |
| Connected mode: organizations, content CRUD, publishing, media (`@orven/sdk`)                    | Fully implemented (live-tested locally only)                         |
| Connected mode: content types other than blog posts                                              | Foundation created (title and slug only)                             |
| Connected mode: versions, preview, delivery preview, members                                     | Not yet implemented                                                  |
| Example in repository CI (`pnpm check`, demo and connected E2E on React and Redact)              | Prepared (jobs defined and rehearsed locally, not yet run on GitHub) |

## Known limitations

- **Demo mode has no authentication:** every request is the seeded owner (roles are stored but
  not enforced). Do not expose it on a network.
- **Connected sign-in is self-hosted only:** OrvenCMS password sessions. Cloud mode (OIDC only)
  is refused with an explanation. Login rate limits are per client IP in OrvenCMS, so list the
  showcase in `ORVEN_TRUSTED_PROXIES` there or all visitors share one budget. The showcase adds
  its own per-visitor pre-limit (S2). See `DEPLOYMENT.md` and `SECURITY.md`.
- **An ended session loses unsaved editor changes:** the redirect to sign-in skips the
  unsaved-changes prompt, because nothing can be saved without a session.
- **Connected mode follows the API's limits:** no search, sort or totals; no collections,
  taxonomy, authors or activity; media lists have no filters. See `SDK-DISCOVERY.md`.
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

Done in Phase 3A: per-user sessions instead of a shared token; `Cross-Origin-Resource-Policy:
cross-origin` on public media (proxy removed); stable conflict `reason`s (message-text check
removed); the SDK README's `entries.create` example fixed.

1. **Phase 3B: connected editor depth.** Version history and restore (`versions`, `restore`), draft
   preview through `previewToken` and `delivery.preview`, fields of `page` and `event`, and
   abortable requests (`AbortSignal` through server functions), and axe-core checks. Plan:
   `PHASE-3B-PLAN.md`. Before the editors grow, the save-related fixes from
   `PHASE-3A-REMEDIATION.md` (expected-organization guard, draft rescue).
2. **Scheduled publishing as a job.** Replace lazy promotion with a job runner, so publishing
   triggers webhooks and cache purges on time.
3. **Production serving.** The Nitro plugin for a Node or container build, health checks, and
   structured logs.
4. **Performance.** Route-level code splitting, and image derivatives behind the storage port
   (S3 or R2 adapter).
5. **Editor depth (demo).** Version history and diff (the activity log already records changes),
   autosave to the server, inline media upload from the editor, and localization.
6. **Search.** SQLite FTS5 with ranking, then the OrvenCMS search API once available.
7. **Redact by default?** Re-evaluate when Redact reaches 1.0. Run `pnpm test:e2e:redact` in
   CI first.
8. **Quality gates.** CI runs `pnpm check`, the demo E2E on React and Redact, and a connected
   job (PostgreSQL service, local OrvenCMS, generated accounts) with the live suite and the
   connected E2E on both runtimes. Next: axe-core checks.
