# @orven/admin

React admin interface for OrvenCMS. Owner: **admin-ui-engineer**.

```bash
pnpm --filter @orven/admin dev     # http://localhost:5173 (proxies /api → http://localhost:3000)
pnpm --filter @orven/admin build   # static files in dist/, served by the server under /admin/
```

- **Stack:** React 19, Vite 8, TypeScript. No UI framework, no router library: a small token-based
  design system (`src/styles/tokens.css`, `src/components/ui.tsx`) and a History-API router
  (`src/lib/router.ts`, aware of the `/admin/` base path).
- **Data access:** only through `@orven/sdk` (`src/lib/api.ts`), in cookie-session mode
  (`credentials: 'include'`, automatic `X-Orven-CSRF` header). The admin contains no business
  rules – validation, authorization and tenant scoping happen on the server. Permissions from
  `GET /v1/organizations/{id}/access` only hide or disable actions.
- **Auth:** the state comes from `GET /v1/auth/session` (401 = signed out). On a fresh install the
  setup wizard (`GET/POST /v1/setup`) creates the first administrator and organization; in cloud
  mode a hint is shown instead. Any 401 on a protected request returns to the sign-in page with a
  "session expired" message. No tokens are stored in the browser.
- **Pages:** Dashboard, Organizations, Locations (incl. brands), Dishes, Content (types, entry list,
  page builder with dynamic zones, block picker, SEO, versions, preview, publish), Media library,
  Members, Settings (password change).
- **API base URL:** same origin – `''` in production builds, `/api` in dev (proxied).
  `ORVEN_API_PROXY_TARGET` overrides the dev proxy target; `VITE_ORVEN_API_URL` sets the default
  at build time. Settings has an advanced override for development.
