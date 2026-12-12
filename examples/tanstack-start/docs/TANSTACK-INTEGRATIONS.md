# TanStack integrations

Each library is used for a real job in the product. The Developer Tools page (`/developer`)
has a tab per library that shows it working. This file records where each library is used,
how, and what we learned. Versions are the ones in `package.json`; the Developer Tools
overview tab reads them from there.

| Library   | Main uses                                                               | Status                |
| --------- | ----------------------------------------------------------------------- | --------------------- |
| Start     | SSR, server functions, the `/uploads/$` server route, import protection | Fully implemented     |
| Router    | File routes, typed search params, loaders, blockers, breadcrumbs        | Fully implemented     |
| Query     | All server state, SSR hydration, infinite feed, optimistic reorder      | Fully implemented     |
| Table     | Content list (server-side), client tables, 100k-row demo                | Fully implemented     |
| Form      | Editor, settings, dialogs, array-field playground                       | Fully implemented     |
| Virtual   | Content rows, activity feed, 100k-row demo                              | Fully implemented     |
| Pacer     | Debounced search, throttled recovery writes, upload queue, demos        | Fully implemented     |
| Hotkeys   | Registry, sequences, rebinding with conflict checks, recorder           | Fully implemented     |
| Highlight | Code fences, delivery JSON, developer snippets                          | Fully implemented     |
| Markdown  | Editor preview, public preview, playground                              | Fully implemented     |
| Devtools  | One shell with Query, Router, Form, Pacer and Hotkeys panels (dev only) | Fully implemented     |
| Redact    | Opt-in alternative runtime; full e2e suite passes on it                 | Prepared (evaluation) |

Connected mode (`ORVEN_SHOWCASE_MODE=connected`, see `SDK-INTEGRATION.md`) uses the same
libraries against OrvenCMS through `@orven/sdk`. The notes marked **Connected** below describe
what changes when the data is remote.

## TanStack Start

- **Server functions:** all data access goes through `createServerFn` in
  `src/server/functions/*.functions.ts`. Each one has a Zod `.validator(...)`, uses `GET` for
  reads and `POST` for writes, and calls one service. Input types flow to the client with no
  hand-written API layer.
- **Server route:** `src/routes/uploads/$.ts` streams media bytes through the `MediaStorage`
  port with cache headers.
- **SSR + Query:** `setupRouterSsrQueryIntegration` dehydrates what loaders fetched, so the
  first paint has data and the client does not refetch.
- **Import protection:** server-only modules end in `.server.ts` and cannot be imported into
  client code.
- **Cookies:** the workspace and sidebar state are cookies, read with `getCookie` on the
  server. The workspace cookie is HTTP-only. In connected mode, the visitor's OrvenCMS session
  is one more server-only cookie (`session.server.ts`, see `AUTHENTICATION.md`).
- **CSRF:** the explicit `csrfMiddleware` in `src/start.ts` covers every server function, GET
  included. It checks `Sec-Fetch-Site`, then `Origin`, then `Referer`, and rejects requests
  with none of them. `src/start.test.ts` runs it against each case, so changing an option
  fails a unit test.
- **Redirects from server functions:** a server function can `throw redirect(...)`; the
  client fetcher rethrows it. Connected mode uses this for ended sessions
  (`guard.server.ts`). **Gotcha:** `useServerFn` catches redirects and navigates by itself,
  without `ignoreBlocker`, so an editor's blocker stops it, and the call resolves to
  `undefined`. Connected components therefore call server functions directly inside
  `useMutation`, and the router's cache handler navigates (see Query below).
- **Hosting note:** the build output is `dist/`, served by `vite preview`, which runs SSR. A
  Node server bundle (`.output/`) would need the Nitro Vite plugin; we did not add it, to keep
  the example dependency-light (see ROADMAP).

## TanStack Router

- File-based routes with a pathless `_app` layout for the shell. `content.tsx` and
  `collections.tsx` are pass-through layouts that give detail pages a breadcrumb parent.
- `validateSearch` with Zod for every list: content filters, sort, page and size; activity
  filters; media query and kind; and the developer `?tab=`. List state is shareable and
  survives a reload.
- Loaders call `ensureQueryData`/`ensureInfiniteQueryData` and return a `crumb` for dynamic
  breadcrumbs. Missing records throw `notFound()`.
- `useBlocker({ shouldBlockFn, enableBeforeUnload, withResolver: true })` guards unsaved edits
  in the editor and in Settings, with an in-app dialog rather than the browser's. The
  sign-in redirect after an ended session passes `ignoreBlocker: true`, because nothing can
  be saved without a session.
- `beforeLoad` on `_app` adds the current page as `redirect` to a sign-in redirect from the
  shell query. `/sign-in` validates its search (`reason`, `redirect`) with Zod, and
  `safeRedirect` keeps the target same-origin.
- `defaultPreload: 'intent'` with `defaultPreloadStaleTime: 0`: hovering a link warms the
  Query cache, and Query decides freshness.
- `router.invalidate()` re-runs loaders after renames, so breadcrumbs update.
- `ClientOnly` wraps the router inspector's live route table, which differs between server
  and client.
- **Gotcha:** `Route.useMatch()` has no `hash`; use `useLocation({ select })` for in-page
  anchors (Settings sections).

## TanStack Query

- `src/lib/query-keys.ts` is a key factory with every key under `['ws', workspaceId]`.
  `src/lib/queries.ts` holds the `queryOptions`/`infiniteQueryOptions` shared by loaders and
  components.
- **Mutations** update the narrowest data:
  - Editor saves write the detail cache with `setQueryData` and invalidate lists with
    `refetchType: 'none'`, so lists refetch only when next shown.
  - The collection reorder is optimistic: `onMutate` snapshots, `onError` rolls back,
    `onSettled` invalidates.
- **Infinite query:** the activity log pages with a cursor, and the virtualizer asks for the
  next page as you approach the end.
- **Connected:** keys live under `['orven', organizationId]` (`qk.orven.*`). Entry lists and
  media are `infiniteQueryOptions` over OrvenCMS cursors (`nextCursor`). Saves `setQueryData`
  the entry and invalidate lists and the overview. Reads retry once, and never retry a redirect,
  because 403 and 404 do not fix themselves and a 401 arrives as a redirect to sign-in. There are no optimistic updates, because the server owns
  revisions, slugs and publication state. Query drops results of abandoned fetches, but the
  query functions do not pass an `AbortSignal` to the server functions yet, so the request to
  OrvenCMS still completes.
- **Redirects in caches:** the `QueryCache` and `MutationCache` `onError` in `router.tsx`
  navigate for redirects that server functions throw. For a sign-in redirect, they add the
  return path, skip blockers and clear the cache afterwards.
  **Gotcha:** `setupRouterSsrQueryIntegration` wraps both caches' `onError` and handles
  redirects first (`handleRedirects`, on by default), so a custom handler never sees them.
  The router passes `handleRedirects: false`.
- **Gotcha: `queryClient.clear()` detaches mounted observers.** A component using
  `useSuspenseQuery` keeps observing the removed query, so data fetched afterwards under the
  same key does not re-render it. The workspace switcher therefore removes the other queries
  and resets the shell query in place (`resetQueries`). It used to show the old workspace name
  until a reload; an E2E test now covers it.
- **Developer Tools → Query:** subscribes to the `QueryCache` (throttled with Pacer) and lists
  every query's key, status, observers and data age, with invalidate and refetch buttons.

## TanStack Table (v9)

- **Content list** (`components/content`):
  - Features are opt-in with `tableFeatures({ rowSortingFeature, rowPaginationFeature,
rowSelectionFeature, columnVisibilityFeature, columnSizingFeature, columnResizingFeature })`.
  - Sorting and pagination are manual (server-side, URL-backed).
  - Selection drives the bulk actions: publish, unpublish, archive, delete, all
    workspace-checked on the server.
  - Column visibility is persisted in `localStorage`; columns resize by dragging the header edge.
- **Connected list** (`components/orven/entries-table.tsx`): only `columnSizingFeature`. The
  API has no sort parameter and no totals, so there is no sorting or page-number pagination.
  Rows arrive in creation order, one cursor page at a time.
- **Client tables** (`components/app/client-table.tsx`): one component for authors, users,
  categories and tags. It uses `createSortedRowModel`/`createFilteredRowModel` with
  `globalFilterFn: 'includesString'`, `aria-sort` and sort buttons in headers.
- **v9 notes:**
  - Row models are passed in `tableFeatures` (e.g. `sortedRowModel: createSortedRowModel()`).
  - `createColumnHelper<Features, Row>()` needs the features type.
  - `column.size` and `getSize()` exist only with `columnSizingFeature`.
  - Augmenting `ColumnMeta` must repeat the original type parameters.

## TanStack Form

- `src/integrations/form.tsx` builds the app's form kit with `createFormHook`. Its field
  components (`TextField`, `TextareaField`, `SelectField`) render shadcn `Field` primitives
  with labels, descriptions and `aria-invalid`/error wiring.
- **Editor:**
  - Zod `onChange` validation for the whole draft, plus a debounced async slug-availability
    check (`onChangeAsync`, `onChangeAsyncDebounceMs`).
  - Typed `onSubmitMeta` carries the intent (save, publish, schedule, …).
  - Server `fieldErrors` are written back with `setFieldMeta`.
  - `isDefaultValue` drives the dirty state and the blocker.
  - A throttled listener writes a crash-recovery copy to `localStorage`.
- **Dialogs:** create/edit for collections, categories and tags; invite user; workspace
  settings.
- **Developer Tools → Form:** an array field (`mode="array"`, `pushValue`/`removeValue`), a
  schema with cross-field rules, an async validator, and a live view of `form.store`.
- **Gotcha 1:** while any async field validator is pending, `canSubmit` is `false`, and the
  first `handleSubmit()` in that window returns without submitting or reporting an error.
  Pressing `Mod+S` right after typing a title hit this. The editor waits for
  `isFieldsValidating` to clear before calling `handleSubmit`
  (`components/editor/content-editor.tsx`), and an e2e test covers it.
- **Connected editor** (`components/orven/connected-editor.tsx`): the same kit and the same
  `Mod+S` behaviour, now shared as `hooks/use-settled-submit.ts` (waits up to 5 s for pending
  validation, ignores repeats). OrvenCMS 422 `issues` and duplicate-slug 409s become field
  errors through `setFieldMeta`. Stale revisions show a conflict alert. The connected e2e
  suite presses `Mod+S` right after typing and on the Redact build too.
- **Gotcha 2:** form-level schema errors for an array row added after the last change are
  not distributed to that row's field meta. The playground reads them from `form.state.errors`
  by path instead.

## TanStack Virtual

- **Content list:** rows are virtualized (`useVirtualizer`, fixed row height, overscan 8)
  inside the table body, so page sizes up to 100 stay cheap.
- **Activity log:** a flattened list of day headers and records feeds one virtualizer, and
  reaching the end loads the next infinite-query page. About 25 rows are in the DOM whatever
  the number loaded.
- **Connected list:** the virtualizer's last visible index drives `fetchNextPage()` five rows
  before the end of what is loaded, so cursor pagination and virtualization combine without a
  total count.
- **Developer Tools → Table:** 1k / 10k / 100k generated rows with Table + Virtual, plus a
  rendered-row counter.

## TanStack Pacer

| Where                                        | Utility                                          | Why                                                      |
| -------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Content, media, activity search              | `useDebouncer`                                   | Write the query to the URL 250–300 ms after typing stops |
| Connected content filter                     | `useDebouncer`                                   | Same, but it filters loaded rows (the API has no search) |
| Command palette, pickers, add-entries dialog | `useDebouncedValue`                              | Debounce the server search input                         |
| Markdown split/preview                       | `useDebouncedValue`                              | Re-render the preview at most every ~150 ms              |
| Editor recovery copy                         | `useThrottledCallback`                           | Persist to `localStorage` at most once a second          |
| Query inspector                              | `useThrottledCallback`                           | Coalesce QueryCache events                               |
| Media uploads                                | `useAsyncQueuer`                                 | Two uploads at a time, with per-file status              |
| Developer Tools → Pacer                      | `useDebouncer`, `useThrottler`, `useRateLimiter` | Side-by-side timelines with live counters                |

**Gotcha:** `useAsyncQueuer` stops its queue in its unmount cleanup. Under React StrictMode's
mount → unmount → mount, the queue ended up stopped and uploads never started. The upload hook
calls `queuer.start()` in a mount effect.

## TanStack Hotkeys

- **Registry:** `src/integrations/hotkeys.ts` declares every shortcut once (`defineAppHotkeys`)
  with a name, description and group. Sequences such as `G C` are arrays.
- **Provider:** `HotkeysProvider` takes the registry, user overrides from `localStorage`, and
  the platform (so `Mod` is ⌘ or Ctrl). It sets `ignoreDefaultPrevented` so UI SDK widgets that
  call `preventDefault` do not swallow global shortcuts.
- **Context:** pages register handlers only while mounted. `Mod+S` exists only in the editor;
  `/` focuses the current list's search. `Mod+N` is one global registration whose target pages
  override (`useNewActionOverride`), which avoids duplicate-registration warnings.
- **In the UI:** `<AppHotkeyKbd id>` renders the current binding next to buttons and menu
  items, so a rebinding shows up everywhere.
- **Settings → Shortcuts:**
  - `useHotkeyRecorder` (up to two steps, 1.5 s idle) records a new binding.
  - A `validate` hook rejects conflicts and names the action that already uses the binding.
  - `useCustomHotkeys` persists the change. Each row has a restore button, and "Restore all
    defaults" resets everything.
- **Developer Tools → Hotkeys:** a live registry from `useHotkeyRegistrations` with trigger
  counts and sequence progress, held keys (`useHeldKeys`), and conflict detection with
  `findAppHotkeyConflicts`.

## TanStack Highlight

`src/integrations/highlight.ts` creates one isomorphic highlighter with eight languages (css,
html, json, markdown, shell, ts, tsx, yaml); only registered grammars ship. It is used by:

- Markdown code fences, through `createTanStackMarkdownHighlighter`;
- `CodeBlock` (`createHighlightedCodeBlockProps`) for the delivery JSON on the preview page,
  the form store viewer and developer snippets.

Token colors are CSS variables (`--code-*`) with light and dark values.

Search-term highlighting in tables and the command palette is not TanStack Highlight. That is
a syntax highlighter; matching user terms is a small `HighlightMatches` component (`<mark>`
around matches, Unicode-aware, unit-tested).

## TanStack Markdown

`components/markdown/markdown-view.tsx` renders entry bodies with `<Markdown>` from
`@tanstack/markdown/react`:

- it produces React nodes, not `innerHTML`;
- it has heading anchors;
- component overrides add `rel="nofollow noopener noreferrer"` to external links and lazy-load
  images;
- code fences go through TanStack Highlight.

The editor's write, split and preview modes, the public preview and the Markdown playground all
use it.

## TanStack Devtools

`src/integrations/devtools.tsx` mounts `TanStackDevtools` with panels for Query, Router, Form,
Pacer and Hotkeys. The root route lazy-imports it behind `import.meta.env.DEV`, and
`@tanstack/devtools-vite` runs with `removeDevtoolsOnBuild: true`, so production bundles
contain none of it.

## TanStack Redact

Redact is an alternative runtime with the React 19 API, aimed at smaller bundles.

**Decision:** React stays the default runtime. Redact is opt-in and fully reversible: it is one
environment variable, with no source changes.

- `ORVEN_RUNTIME=redact` makes `vite.config.ts` add `redact({ preset: 'full' })` after the
  Start and React plugins.
- Following Redact's Start guide, it also sets `ssr.noExternal: true`, so SSR dependencies are
  bundled and their `react` imports are redirected too. `better-sqlite3` stays external because
  it is a native addon.
- The Developer Tools overview shows which runtime is active (`VITE_ORVEN_RUNTIME`).

Measured on this app (Vite production build):

|                      | React 19.3           | Redact (`full`)      |
| -------------------- | -------------------- | -------------------- |
| Entry chunk          | 702 kB (232 kB gzip) | 537 kB (185 kB gzip) |
| All client JS, gzip  | 475 kB               | 426 kB               |
| e2e suite (11 tests) | pass                 | pass                 |

Re-measured with connected mode included (2026-12-12): all client JS is 479 KiB gzip on React
and 430 KiB on Redact. The demo e2e suite (11 tests) and the connected e2e suite (3 tests,
against a live local OrvenCMS) pass on both runtimes.

**What we hit:** with only the Vite plugin, SSR failed with a hook-dispatcher error. Server
dependencies, including `react-dom/server`, were external and loaded real React, while app
code used Redact. Bundling SSR dependencies (`ssr.noExternal`) fixed it, as the Redact docs
prescribe.

**Why not the default yet:** the saving is about 10% of client JS, gzipped. Redact is pre-1.0
(0.3). UI SDK, Testing Library and the devtools are developed against React. Re-evaluate
when Redact is stable, and run `pnpm test:e2e:redact` in CI before switching.
