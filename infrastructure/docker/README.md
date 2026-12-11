# Docker image

`Dockerfile` builds the production image of OrvenCMS: the server plus the built admin SPA (served
under `/admin`). Build it from the repository root:

```bash
docker build -f infrastructure/docker/Dockerfile -t orven-server:local .
# Behind a TLS-intercepting proxy (the CA never ends up in a layer):
docker build --secret id=ca,src=/path/to/ca-bundle.crt -f infrastructure/docker/Dockerfile -t orven-server:local .
```

Stages: `base` (pnpm via corepack) → `deps` (`pnpm fetch` from the lockfile) → `build` (offline
install, `turbo run build` for server and admin, `pnpm deploy --prod --offline`) → `runtime`
(`node:22-alpine`, user `node`, production files only; npm, npx, corepack and yarn removed).

Runtime contract:

- `node dist/main.js` as PID 1; `SIGTERM` shuts down gracefully.
- Port 3000 on `0.0.0.0`; liveness `GET /health` (image `HEALTHCHECK`), readiness
  `GET /health/ready`.
- Media volume `/var/lib/orven/media`; admin at `/app/admin` (`ORVEN_ADMIN_DIR`).
- Required at runtime: `ORVEN_DEPLOYMENT_MODE`, `DATABASE_URL`, `ORVEN_PREVIEW_SECRET`.
- Migrations: `node dist/cli/migrate.js up` as a one-shot job before starting the server.
- Recovery: `node dist/cli/admin.js status | reset-password | grant-owner | purge-sessions`.

Docs: [deployment guide](../../docs/guides/docker-deployment.md),
[development and local builds](../../docs/development/docker-development.md),
[ADR 0012](../../docs/architecture/decisions/0012-container-image-and-migrations.md),
[validation report](../../docs/development/docker-validation-report.md).
