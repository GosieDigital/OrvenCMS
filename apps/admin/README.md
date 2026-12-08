# @orven/admin

React admin interface for OrvenCMS. Owner: **admin-ui-engineer**.

```bash
pnpm --filter @orven/admin dev     # http://localhost:5173 (proxies /api → http://localhost:3000)
pnpm --filter @orven/admin build   # static files in dist/
```

- **Stack:** React 19, Vite 8, TypeScript. No UI framework, no router library: a small token-based
  design system (`src/styles/tokens.css`, `src/components/ui.tsx`) and a History-API router.
- **Data access:** only through `@orven/sdk` (`src/lib/api.ts`). The admin contains no business rules –
  validation, authorization and tenant scoping happen on the server.
- **Pages:** Dashboard, Organizations, Locations (incl. brands), Dishes, Settings.
- **Auth (0.0.1):** paste a bearer token in Settings (`pnpm --filter @orven/server token`).
  An OIDC login flow is planned.
- `ORVEN_API_PROXY_TARGET` overrides the dev proxy target; `VITE_ORVEN_API_URL` sets the default API URL at build time.
